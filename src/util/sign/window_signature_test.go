package sign

import (
	"encoding/json"
	"testing"
)

func TestObservationSignature(t *testing.T) {
	var v map[string]any
	if err := json.Unmarshal([]byte(`{"status": 5, "order_id": "abababababababababababababababab", "trade_id": "ZZZZZZZZZZZZZZZZZZZZZZZZ", "block_transaction_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "amount": 100, "actual_amount": 0.12345, "pid": "1000", "receive_address": "address", "network": "litecoin", "token": "LTC", "pay_until": 2000000000, "confirm_until": 2000003600, "seen_at": 1999999999}`), &v); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"", "status", "seen_at", "pay_until", "confirm_until", "block_transaction_id"} {
		old := v[key]
		if key != "" {
			v[key] = float64(2)
		}
		got, err := GetHMACSHA256(v, "fixture")
		if err != nil {
			t.Fatal(err)
		}
		if (got == "800f6ddfb210477ad53f1308983603b3c2b3e4cbd7be177ea8fb74f621c19767") != (key == "") {
			t.Fatal(key, got)
		}
		if key != "" {
			v[key] = old
		}
	}
}

func TestSignedResult2(t *testing.T) {
	var v map[string]any
	if err := json.Unmarshal([]byte(`{"status": 2, "order_id": "abababababababababababababababab", "trade_id": "ZZZZZZZZZZZZZZZZZZZZZZZZ", "block_transaction_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "amount": 100, "actual_amount": 0.12345, "pid": "1000", "receive_address": "address", "network": "monero", "token": "XMR", "pay_until": 2000000000, "confirm_until": 2000003600, "seen_at": 1999999999, "event_at": 2000003599}`), &v); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"", "status", "event_at", "seen_at", "pay_until", "confirm_until", "block_transaction_id"} {
		old, present := v[key]
		if key != "" {
			v[key] = float64(9)
		}
		got, err := GetHMACSHA256(v, "fixture")
		if err != nil {
			t.Fatal(err)
		}
		if (got == "ce7f14c602579db9691240a039516bc10d8dc9dfa2d46139ddad9c4d765a868c") != (key == "") {
			t.Fatal(key, got)
		}
		if present {
			v[key] = old
		} else {
			delete(v, key)
		}
	}
}

func TestSignedResult5(t *testing.T) {
	var v map[string]any
	if err := json.Unmarshal([]byte(`{"status": 5, "order_id": "abababababababababababababababab", "trade_id": "ZZZZZZZZZZZZZZZZZZZZZZZZ", "block_transaction_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "amount": 100, "actual_amount": 0.12345, "pid": "1000", "receive_address": "address", "network": "monero", "token": "XMR", "pay_until": 2000000000, "confirm_until": 2000003600, "seen_at": 1999999999, "event_at": 1999999999}`), &v); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"", "status", "event_at", "seen_at", "pay_until", "confirm_until", "block_transaction_id"} {
		old, present := v[key]
		if key != "" {
			v[key] = float64(9)
		}
		got, err := GetHMACSHA256(v, "fixture")
		if err != nil {
			t.Fatal(err)
		}
		if (got == "3e615fc4c0dd501a0a4f266eebeb32dad5e5dbbd972b04c259466350e2a7c751") != (key == "") {
			t.Fatal(key, got)
		}
		if present {
			v[key] = old
		} else {
			delete(v, key)
		}
	}
}

func TestSignedResult3(t *testing.T) {
	var v map[string]any
	if err := json.Unmarshal([]byte(`{"status": 3, "order_id": "abababababababababababababababab", "trade_id": "ZZZZZZZZZZZZZZZZZZZZZZZZ", "block_transaction_id": "", "amount": 100, "actual_amount": 0.12345, "pid": "1000", "receive_address": "address", "network": "monero", "token": "XMR", "pay_until": 2000000000, "confirm_until": 2000003600, "event_at": 2000000000}`), &v); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"", "status", "event_at", "seen_at", "pay_until", "confirm_until", "block_transaction_id"} {
		old, present := v[key]
		if key != "" {
			v[key] = float64(9)
		}
		got, err := GetHMACSHA256(v, "fixture")
		if err != nil {
			t.Fatal(err)
		}
		if (got == "d30771a3be11d6d32f61a1dfccd801c4e5fd3dc0853de427f01946a621395d6a") != (key == "") {
			t.Fatal(key, got)
		}
		if present {
			v[key] = old
		} else {
			delete(v, key)
		}
	}
}
