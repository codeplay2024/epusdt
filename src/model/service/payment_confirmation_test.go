package service

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	scanner "github.com/GMWalletApp/ChainScanner"
	"github.com/GMWalletApp/epusdt/internal/testutil"
	"github.com/GMWalletApp/epusdt/model/dao"
	"github.com/GMWalletApp/epusdt/model/data"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/gagliardetto/solana-go"
)

// A single scan source claims a transfer to the order address; the second
// provider reads the same transaction hash paying someone else.
func TestFabricatedNonEVMTransferIsNotCredited(t *testing.T) {
	for _, network := range []string{mdb.NetworkTron, mdb.NetworkSolana} {
		t.Run(network, func(t *testing.T) {
			defer testutil.SetupTestDatabases(t)()
			chain := mdb.Chain{Network: network, DisplayName: network, Enabled: true, MinConfirmations: 1}
			if err := dao.Mdb.Where("network = ?", network).Assign(map[string]any{"enabled": true, "min_confirmations": 1}).FirstOrCreate(&chain).Error; err != nil {
				t.Fatal(err)
			}
			e := scanner.Activity{Network: network, TxID: "0x1234", Height: 10, Confirmations: 10000, TimeMS: time.Now().Add(2 * time.Second).Truncate(time.Second).UnixMilli()}
			token := mdb.ChainToken{Network: network, Enabled: true}
			var recipient string
			var independent json.RawMessage
			switch network {
			case mdb.NetworkTron:
				recipient, _ = scanner.Canonical(network, "411111111111111111111111111111111111111111")
				token.Symbol, token.Decimals = "TRX", 6
				transfer := func(to string) json.RawMessage {
					return json.RawMessage(fmt.Sprintf(`{"txID":"0x1234","ret":[{"contractRet":"SUCCESS"}],"raw_data":{"contract":[{"type":"TransferContract","parameter":{"value":{"amount":1000000,"to_address":%q}}}]}}`, to))
				}
				scanned, _ := json.Marshal(scanner.Evidence{Transaction: transfer("411111111111111111111111111111111111111111"), Receipt: json.RawMessage(`{"id":"0x1234"}`)})
				e.Data = scanned
				independent, _ = json.Marshal(scanner.Evidence{
					Transaction: transfer("412222222222222222222222222222222222222222"),
					Receipt:     json.RawMessage(fmt.Sprintf(`{"id":"0x1234","blockNumber":10,"blockTimeStamp":%d}`, e.TimeMS)),
				})
			case mdb.NetworkSolana:
				recipient = "So11111111111111111111111111111111111111112"
				token.Symbol, token.Decimals = "SOL", 9
				e.Data = json.RawMessage(fmt.Sprintf(`{"meta":{"err":null},"transaction":{"signatures":["0x1234"],"message":{"instructions":[{"programId":"11111111111111111111111111111111","parsed":{"type":"transfer","info":{"destination":%q,"lamports":1000000000}}}]}}}`, recipient))
				instruction := make([]byte, 12)
				binary.LittleEndian.PutUint32(instruction, 2)
				binary.LittleEndian.PutUint64(instruction[4:], 1000000000)
				independent, _ = json.Marshal(map[string]any{"slot": 10, "blockTime": e.TimeMS / 1000, "meta": map[string]any{"err": nil}, "transaction": map[string]any{"signatures": []string{e.TxID}, "message": map[string]any{"accountKeys": []string{SystemProgramID, "sender", "AttackerReceiver1111111111111111111111111111"}, "instructions": []any{map[string]any{"programIdIndex": 0, "accounts": []int{1, 2}, "data": solana.Base58(instruction)}}}}})
			}
			if err := dao.Mdb.Where("network = ? AND symbol = ?", network, token.Symbol).Assign(token).FirstOrCreate(&token).Error; err != nil {
				t.Fatal(err)
			}
			order := mdb.Orders{TradeId: "trade", OrderId: "order", Network: network, Token: token.Symbol, Amount: 1, ActualAmount: 1, ReceiveAddress: normalizeOrderAddressByNetwork(network, recipient), Status: mdb.StatusWaitPay}
			if err := dao.Mdb.Create(&order).Error; err != nil {
				t.Fatal(err)
			}
			if err := data.LockTransaction(network, order.ReceiveAddress, order.Token, order.TradeId, 1, time.Minute); err != nil {
				t.Fatal(err)
			}
			e.Addresses = []string{recipient}
			if err := ApplyChainActivity(context.Background(), e); err != nil {
				t.Fatal(err)
			}
			var job mdb.PaymentConfirmation
			if err := dao.Mdb.Take(&job).Error; err != nil {
				t.Fatal(err)
			}
			err := ConfirmPayment(t.Context(), nil, func(context.Context, string, string, int64) (json.RawMessage, error) { return independent, nil }, job)
			if !errors.Is(err, errPaymentMismatch) {
				t.Fatalf("ConfirmPayment err=%v, want payment mismatch", err)
			}
			got, err := data.GetOrderInfoByTradeId(order.TradeId)
			if err != nil || got.Status == mdb.StatusPaySuccess {
				t.Fatalf("fabricated transfer was credited: status=%d err=%v", got.Status, err)
			}
		})
	}
}

func TestFailedIndependentEVMReceiptMovesOrderToReview(t *testing.T) {
	defer testutil.SetupTestDatabases(t)()
	ctx := context.Background()
	const network = mdb.NetworkEthereum
	const wallet = "0x1111111111111111111111111111111111111111"
	const contract = "0x2222222222222222222222222222222222222222"
	txID := "0x" + strings.Repeat("11", 32)
	scannedBlock := "0x" + strings.Repeat("cd", 32)
	independentBlock := "0x" + strings.Repeat("ef", 32)
	chain := mdb.Chain{Network: network, DisplayName: network, Enabled: true, MinConfirmations: 1}
	if err := dao.Mdb.Where("network = ?", network).Assign(map[string]any{"enabled": true, "min_confirmations": 1}).FirstOrCreate(&chain).Error; err != nil {
		t.Fatal(err)
	}
	token := mdb.ChainToken{Network: network, Symbol: "USDT", ContractAddress: contract, Decimals: 6, Enabled: true}
	if err := dao.Mdb.Where("network = ? AND symbol = ?", network, token.Symbol).Assign(token).FirstOrCreate(&token).Error; err != nil {
		t.Fatal(err)
	}
	order := mdb.Orders{TradeId: "failed-receipt-order", OrderId: "failed-receipt-order", Network: network, Token: token.Symbol, Amount: 1, ActualAmount: 1, ReceiveAddress: wallet, Status: mdb.StatusWaitPay}
	if err := dao.Mdb.Create(&order).Error; err != nil {
		t.Fatal(err)
	}
	if err := data.LockTransaction(network, wallet, token.Symbol, order.TradeId, order.ActualAmount, time.Hour); err != nil {
		t.Fatal(err)
	}
	logData := fmt.Sprintf(`{"address":%q,"topics":["0x%s","0x%s","0x%s"],"data":"0x%064x","transactionHash":%q,"blockHash":%q}`, contract, transferSignature, strings.Repeat("0", 64), strings.Repeat("0", 24)+wallet[2:], 1_000_000, txID, scannedBlock)
	activity := scanner.Activity{
		Network: network, Height: 17, TxID: txID, TimeMS: time.Now().Add(time.Second).UnixMilli(),
		Confirmations: 1, Addresses: []string{wallet},
		Data: json.RawMessage(fmt.Sprintf(`{"transaction":{"hash":%q,"blockHash":%q,"blockNumber":"0x11","from":"0x3333333333333333333333333333333333333333","to":%q,"input":"0x","value":"0x0"},"logs":[%s],"receipt":{"transactionHash":%q,"blockHash":%q,"blockNumber":"0x11","status":"0x1","logs":[%s]}}`, txID, scannedBlock, contract, logData, txID, scannedBlock, logData)),
	}
	if err := ApplyChainActivity(ctx, activity); err != nil {
		t.Fatal(err)
	}
	independent := json.RawMessage(fmt.Sprintf(`{"transaction":{"hash":%q,"blockHash":%q,"blockNumber":"0x12","from":"0x3333333333333333333333333333333333333333","to":%q,"input":"0x","value":"0x0"},"receipt":{"transactionHash":%q,"blockHash":%q,"blockNumber":"0x12","status":"0x0","logs":[]}}`, txID, independentBlock, contract, txID, independentBlock))
	worked, err := processDueConfirmation(ctx, nil, func(context.Context, string, string, int64) (json.RawMessage, error) {
		return independent, nil
	})
	if err != nil || !worked {
		t.Fatalf("process confirmation: worked=%v err=%v", worked, err)
	}
	got, err := data.GetOrderInfoByTradeId(order.TradeId)
	if err != nil || got.Status != mdb.StatusManualReview {
		t.Fatalf("order status=%d err=%v, want manual review", got.Status, err)
	}
	callbacks, err := data.GetPendingCallbackOrders(3, 10)
	if err != nil || len(callbacks) != 0 {
		t.Fatalf("callback rows=%d err=%v", len(callbacks), err)
	}
}
