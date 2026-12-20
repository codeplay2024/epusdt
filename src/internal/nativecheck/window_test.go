package nativecheck

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestWindowEvidence(t *testing.T) {
	for _, coin := range []string{"litecoin", "monero"} {
		for _, scenario := range []string{"first", "mature", "insufficientDepth", "missingBlock", "cutoff", "after", "wrongHash", "short", "over", "unsafe", "badHeight", "locked", "unconfirmed", "old", "wrongAddress"} {
			t.Run(coin+"/"+scenario, func(t *testing.T) {
				x := coin == "monero"
				h := strings.Repeat("a", 64)
				block := strings.Repeat("b", 64)
				depth, stamp, height, amount := 12, 1150, 101, 100
				expected := h
				if scenario == "first" {
					depth = 1
					expected = ""
				}
				if scenario == "unconfirmed" {
					depth = 0
					expected = ""
				}
				if scenario == "insufficientDepth" {
					depth = 2
				}
				if scenario == "cutoff" {
					stamp = 1200
				}
				if scenario == "after" {
					stamp = 1201
				}
				if scenario == "old" {
					stamp = 999
				}
				if scenario == "missingBlock" {
					stamp = 0
				}
				if scenario == "wrongHash" {
					expected = block
				}
				if scenario == "badHeight" {
					height = 100
				}
				if scenario == "short" {
					amount = 99
				}
				if scenario == "over" {
					amount = 101
				}
				l := NativeLease{Network: coin, WalletID: 1, Address: "test", Trade: "merchant", Height: 100, Due: 100, Deadline: 2000, Minor: 2}
				addr := l.Address
				if scenario == "wrongAddress" {
					addr = "another"
				}
				index := SubIndex{Minor: 2}
				row := map[string]any{"address": addr, "txid": h, "amount": amount, "confirmations": depth, "timestamp": stamp, "height": height, "type": "in", "subaddr_index": index, "subaddr_indices": []SubIndex{index}, "locked": scenario == "locked" || depth == 1, "double_spend_seen": scenario == "unsafe", "safe": scenario != "unsafe"}
				if !x {
					row["amount"] = map[int]string{99: "0.00000099", 100: "0.00000100", 101: "0.00000101"}[amount]
				}
				rpc := func(ctx context.Context, name string, params, out any) error {
					replies := map[string]any{"get_transfers": map[string]any{"in": []any{row}}, "listunspent": []any{row}, "gettransaction": map[string]any{"txid": h, "blockhash": block, "timereceived": 1100, "confirmations": depth}, "getblockheader": map[string]any{"hash": block, "height": height, "time": stamp, "confirmations": depth}}
					data, _ := json.Marshal(replies[name])
					return json.Unmarshal(data, out)
				}
				p, err := WindowEvidence(context.Background(), rpc, x, l, 1, 1000, 1200, expected)
				want := scenario == "first" || scenario == "mature" || scenario == "over" || (!x && scenario == "locked")
				if err != nil || (p != nil) != want {
					t.Fatal(scenario, p, err)
				}
			})
		}
	}
}
