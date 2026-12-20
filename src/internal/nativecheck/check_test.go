package nativecheck

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/shopspring/decimal"
	"strings"
	"testing"
)

func TestWalletEvidence(t *testing.T) {
	for _, monero := range []bool{true, false} {
		network := "litecoin"
		if monero {
			network = "monero"
		}
		for _, scenario := range []string{"exact", "over", "short", "address", "height", "depth", "late", "early", "hash", "unsafe", "rpc", "precision", "wrongblock", "wrongtx", "index", "double", "unlock", "missing", "wrongchain", "wrongtype"} {
			t.Run(network+"/"+scenario, func(t *testing.T) {
				l := NativeLease{Network: network, Address: "assigned", Trade: "order", Height: 100, Minor: 3, Due: 100, Deadline: 2000}
				hash, block := strings.Repeat("a", 64), strings.Repeat("b", 64)
				a := map[string]any{"address": l.Address, "txid": hash, "amount": 100, "height": 101, "confirmations": 10, "timestamp": 1300, "type": "in", "locked": false, "double_spend_seen": false, "subaddr_index": SubIndex{0, 3}, "subaddr_indices": []SubIndex{{0, 3}}, "safe": true}
				tx := map[string]any{"txid": hash, "blockhash": block, "timereceived": 1300, "confirmations": 10}
				header := map[string]any{"height": 101, "hash": block, "confirmations": 10}
				switch scenario {
				case "over":
					a["amount"] = 101
				case "short":
					a["amount"] = 99
				case "wrongchain":
					l.Network = "other"
				case "address":
					a["address"] = "other"
				case "height":
					a["height"] = 100
					header["height"] = 100
				case "depth":
					a["confirmations"] = 5
				case "late":
					a["timestamp"] = 2000
					tx["timereceived"] = 2000
				case "early":
					a["timestamp"] = 999
					tx["timereceived"] = 999
				case "hash":
					a["txid"] = strings.Repeat("0", 64)
				case "unsafe":
					a["locked"] = true
					a["safe"] = false
				case "wrongblock":
					if monero {
						return
					}
					header["hash"] = hash
				case "wrongtx":
					if monero {
						return
					}
					tx["txid"] = block
				case "double":
					if !monero {
						return
					}
					a["double_spend_seen"] = true
				case "index":
					if !monero {
						return
					}
					a["subaddr_index"] = SubIndex{0, 2}
				case "unlock":
					if !monero {
						return
					}
					a["unlock_time"] = 3
				case "missing":
					delete(a, "locked")
					delete(a, "safe")
				case "wrongtype":
					if !monero {
						return
					}
					a["type"] = "out"
				}
				if !monero {
					a["amount"] = decimal.New(int64(a["amount"].(int)), -8).String()
				}
				if scenario == "precision" {
					a["amount"] = 0.000001001
				}
				read := func(ctx context.Context, name string, params, out any) error {
					if scenario == "rpc" {
						return errors.New("offline")
					}
					v := map[string]any{"get_transfers": map[string]any{"in": []any{a}}, "listunspent": []any{a}, "gettransaction": tx, "getblockheader": header}[name]
					b, _ := json.Marshal(v)
					return json.Unmarshal(b, out)
				}
				p, err := Payment(context.Background(), read, monero, l, 1, 1000)
				if scenario == "over" || scenario == "exact" {
					if err != nil || p == nil || p.Hash != hash || p.Trade != l.Trade || p.Received < 100 || scenario == "over" && p.Received != 101 {
						t.Fatal(p, err)
					}
				} else if p != nil {
					t.Fatal("unexpected credit", p)
				}
			})
		}
	}
}
func TestPrecision(t *testing.T) {
	for _, digits := range []int32{8, 12} {
		for _, s := range []string{"0", "-1", "10000000000000000"} {
			if _, ok := Units(decimal.RequireFromString(s), digits); ok {
				t.Fatal(s)
			}
		}
		d := decimal.New(11, -digits-1)
		if _, ok := Units(d, digits); ok {
			t.Fatal("excess precision")
		}
		if v, ok := Units(d.RoundCeil(digits), digits); !ok || v != 2 {
			t.Fatal(v)
		}
	}
}

func TestTwoPlaceInvoices(t *testing.T) {
	for _, c := range []struct{ raw, want string }{
		{"0.01234567", "0.02"}, {"0.000000000001", "0.01"}, {"1.20", "1.20"}, {"0.01", "0.01"}, {"1.200000000001", "1.21"},
	} {
		q := Quote(decimal.RequireFromString(c.raw), 2)
		if q.StringFixed(2) != c.want {
			t.Errorf("%s got %s", c.raw, q)
		}
		for _, d := range []int32{8, 12} {
			due, ok := Units(q, d)
			short, valid := Units(q.Sub(decimal.New(1, -d)), d)
			if !ok || !valid || short+1 != due {
				t.Fatal("received amount rounded", c, d)
			}
		}
	}
}

func TestAllocationSequence(t *testing.T) {
	for _, coin := range []string{"LTC", "XMR"} {
		for _, fault := range []string{"ok", "empty", "rpc", "store", "primary"} {
			if coin == "LTC" && (fault == "store" || fault == "primary") {
				continue
			}
			t.Run(coin+"/"+fault, func(t *testing.T) {
				var calls []string
				read := func(_ context.Context, method string, p, out any) error {
					calls = append(calls, method)
					if fault == "rpc" {
						return errors.New("unavailable")
					}
					var v any = "destination"
					if fault == "empty" {
						v = ""
					}
					switch method {
					case "create_address":
						if coin != "XMR" || p.(map[string]any)["account_index"] != uint32(4) {
							t.Fatal(p)
						}
						idx := 1
						if fault == "primary" {
							idx = 0
						}
						v = map[string]any{"address": v, "address_index": idx}
					case "store":
						if fault == "store" {
							return errors.New("not persisted")
						}
						v = map[string]any{}
					case "getnewaddress":
						if coin != "LTC" || p.([]string)[1] != "bech32" {
							t.Fatal(p)
						}
					default:
						t.Fatal(method)
					}
					b, _ := json.Marshal(v)
					return json.Unmarshal(b, out)
				}
				addr, err := Issue(context.Background(), read, coin == "XMR", 4)
				if fault == "ok" {
					if err != nil || addr != "destination" {
						t.Fatal(addr, err)
					}
					if coin == "XMR" && strings.Join(calls, ",") != "create_address,store" {
						t.Fatal(calls)
					}
				} else if err == nil || addr != "" {
					t.Fatal("invalid destination accepted")
				}
			})
		}
	}
}

func TestConfigurableQuotes(t *testing.T) {
	for coin, maxDigits := range map[string]int{"LTC": 8, "XMR": 12} {
		if MaxPlaces(coin) != maxDigits || ValidPlaces(coin, -1) || ValidPlaces(coin, maxDigits+1) || ValidPlaces("other", 2) {
			t.Fatal("invalid precision accepted")
		}
		for i := 0; i <= maxDigits; i++ {
			if !ValidPlaces(coin, i) {
				t.Fatal(coin, i)
			}
			step := decimal.New(1, -int32(i))
			exact := step.Mul(decimal.NewFromInt(3))
			if !Quote(exact, i).Equal(exact) || !Quote(exact.Add(step.Div(decimal.NewFromInt(10))), i).Equal(exact.Add(step)) {
				t.Fatal(coin, i)
			}
		}
	}
}
