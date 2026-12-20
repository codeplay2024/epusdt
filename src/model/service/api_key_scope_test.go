package service

import (
	"testing"

	"github.com/GMWalletApp/epusdt/internal/testutil"
	"github.com/GMWalletApp/epusdt/model/data"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/GMWalletApp/epusdt/model/request"
	"github.com/GMWalletApp/epusdt/util/constant"
)

func TestCustomApiKeyUsesOnlyBoundWalletAndAsset(t *testing.T) {
	cleanup := testutil.SetupTestDatabases(t)
	defer cleanup()

	first, err := data.AddWalletAddress(testutil.TronAddress)
	if err != nil {
		t.Fatalf("add first wallet: %v", err)
	}
	second, err := data.AddWalletAddress(testutil.SecondTronAddress)
	if err != nil {
		t.Fatalf("add second wallet: %v", err)
	}

	key := &mdb.ApiKey{Name: "shop-a", Pid: "2001", SecretKey: "secret-a", AssetScope: mdb.ApiKeyScopeCustom, Status: mdb.ApiKeyStatusEnable}
	if err := data.CreateApiKey(key); err != nil {
		t.Fatalf("create key: %v", err)
	}
	if err := data.ReplaceApiKeyScope(key.ID, mdb.ApiKeyScopeCustom, []uint64{second.ID}, []mdb.ApiKeyAsset{{Network: "tron", Token: "USDT"}}); err != nil {
		t.Fatalf("bind scope: %v", err)
	}

	resp, err := CreateTransaction(newCreateTransactionRequest("scoped-order", 1), key)
	if err != nil {
		t.Fatalf("create scoped order: %v", err)
	}
	if resp.ReceiveAddress != testutil.SecondTronAddress {
		t.Fatalf("receive address = %s, want bound wallet", resp.ReceiveAddress)
	}

	denied := newCreateTransactionRequest("scoped-eth", 1)
	denied.Network = "ethereum"
	denied.Token = "USDT"
	if _, err := CreateTransaction(denied, key); err != constant.ApiKeyAssetDeniedErr {
		t.Fatalf("denied asset error = %v, want %v", err, constant.ApiKeyAssetDeniedErr)
	}

	open := newCreateTransactionRequest("open-order", 2)
	openResp, err := CreateTransaction(open, nil)
	if err != nil {
		t.Fatalf("unscoped order: %v", err)
	}
	if openResp.ReceiveAddress != testutil.TronAddress && openResp.ReceiveAddress != first.Address {
		t.Fatalf("unscoped order used bound wallet %s", openResp.ReceiveAddress)
	}
}

func TestDeletedApiKeyDoesNotFallBackToAllAssets(t *testing.T) {
	cleanup := testutil.SetupTestDatabases(t)
	defer cleanup()

	wallet, err := data.AddWalletAddress(testutil.TronAddress)
	if err != nil {
		t.Fatalf("add wallet: %v", err)
	}
	key := &mdb.ApiKey{Name: "shop-b", Pid: "2002", SecretKey: "secret-b", AssetScope: mdb.ApiKeyScopeCustom, Status: mdb.ApiKeyStatusEnable}
	if err := data.CreateApiKey(key); err != nil {
		t.Fatalf("create key: %v", err)
	}
	if err := data.ReplaceApiKeyScope(key.ID, mdb.ApiKeyScopeCustom, []uint64{wallet.ID}, []mdb.ApiKeyAsset{{Network: "tron", Token: "USDT"}}); err != nil {
		t.Fatalf("bind scope: %v", err)
	}
	if err := data.DeleteApiKeyScope(key.ID); err != nil {
		t.Fatalf("delete scope: %v", err)
	}
	if err := data.DeleteApiKeyByID(key.ID); err != nil {
		t.Fatalf("delete key: %v", err)
	}

	if _, err := data.WalletsForApiKey(key.ID, "tron"); err != constant.OrderApiKeyUnavailableErr {
		t.Fatalf("deleted key wallets error = %v, want %v", err, constant.OrderApiKeyUnavailableErr)
	}
	allowed, err := data.ApiKeyAllowsAsset(key.ID, "tron", "USDT")
	if err != constant.OrderApiKeyUnavailableErr || allowed {
		t.Fatalf("deleted key asset allowed=%v err=%v", allowed, err)
	}
}

func TestCustomApiKeyCannotSwitchToOkPayUnlessAllowed(t *testing.T) {
	cleanup := testutil.SetupTestDatabases(t)
	defer cleanup()

	wallet, err := data.AddWalletAddress(testutil.TronAddress)
	if err != nil {
		t.Fatalf("add wallet: %v", err)
	}
	key := &mdb.ApiKey{Name: "shop-c", Pid: "2003", SecretKey: "secret-c", AssetScope: mdb.ApiKeyScopeCustom, Status: mdb.ApiKeyStatusEnable}
	if err := data.CreateApiKey(key); err != nil {
		t.Fatalf("create key: %v", err)
	}
	if err := data.ReplaceApiKeyScope(key.ID, mdb.ApiKeyScopeCustom, []uint64{wallet.ID}, []mdb.ApiKeyAsset{{Network: "tron", Token: "USDT"}}); err != nil {
		t.Fatalf("bind scope: %v", err)
	}
	resp, err := CreateTransaction(newCreateTransactionRequest("scoped-okpay", 1), key)
	if err != nil {
		t.Fatalf("create scoped order: %v", err)
	}
	if _, err := SwitchNetwork(&request.SwitchNetworkRequest{TradeId: resp.TradeId, Token: "USDT", Network: "okpay"}); err != constant.ApiKeyAssetDeniedErr {
		t.Fatalf("okpay switch error = %v, want %v", err, constant.ApiKeyAssetDeniedErr)
	}
	if _, err := SwitchNetwork(&request.SwitchNetworkRequest{TradeId: resp.TradeId, Token: "USDC", Network: "xlayer"}); err != constant.ApiKeyAssetDeniedErr {
		t.Fatalf("xlayer switch error = %v, want %v", err, constant.ApiKeyAssetDeniedErr)
	}
}
