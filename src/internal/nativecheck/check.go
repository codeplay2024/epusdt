// Package nativecheck validates wallet evidence. It has no network, database or wallet client.
package nativecheck

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/shopspring/decimal"
	"regexp"
	"strings"
)

var errNative = errors.New("invalid wallet evidence")
var nativeHash = regexp.MustCompile("^[0-9a-f]{64}$")

type SubIndex struct{ Major, Minor uint32 }
type Read func(context.Context, string, any, any) error

// Never delete leases on expiry, wallet removal or order cleanup.
type NativeLease struct {
	WalletID uint64 `gorm:"index"`
	Network  string `gorm:"primaryKey"`
	Address  string `gorm:"primaryKey"`
	Trade    string `gorm:"uniqueIndex;not null"`
	Height   uint64
	Account  uint32
	Minor    uint32
	Due      uint64
	Deadline int64
}

type NativeReceipt struct {
	Block    string `gorm:"-"`
	Hash     string `gorm:"primaryKey"`
	Trade    string `gorm:"uniqueIndex;not null"`
	Received uint64
	Height   uint64
}

// Only the invoice is rounded. Never round received funds.
func Quote(value decimal.Decimal, places int) decimal.Decimal { return value.RoundCeil(int32(places)) }
func MaxPlaces(symbol string) int {
	switch symbol {
	case "LTC":
		return 8
	case "XMR":
		return 12
	}
	return -1
}
func ValidPlaces(symbol string, n int) bool { return n >= 0 && n <= MaxPlaces(symbol) }
func Units(amount decimal.Decimal, digits int32) (uint64, bool) {
	units := amount.Shift(digits)
	if digits == 0 || !units.IsPositive() || !units.Equal(units.Truncate(0)) || units.GreaterThan(decimal.NewFromInt(1<<53-1)) {
		return 0, false
	}
	return uint64(units.IntPart()), true
}
func ValidHash(s string) bool { return nativeHash.MatchString(s) && s != strings.Repeat("0", 64) }
func Payment(ctx context.Context, read Read, monero bool, l NativeLease, confirmations int, start int64) (*NativeReceipt, error) {
	return inspect(ctx, read, monero, l, confirmations, start, l.Deadline, false, "")
}
func WindowEvidence(ctx context.Context, read Read, monero bool, l NativeLease, confirmations int, start, payUntil int64, expected string) (*NativeReceipt, error) {
	if payUntil <= start || payUntil > l.Deadline {
		return nil, errNative
	}
	return inspect(ctx, read, monero, l, confirmations, start, payUntil, true, expected)
}
func inspect(ctx context.Context, read Read, monero bool, l NativeLease, confirmations int, start, payUntil int64, window bool, expected string) (*NativeReceipt, error) {
	observe := window && expected == ""
	xdepth, ldepth := max(10, confirmations), max(6, confirmations)
	if observe {
		xdepth, ldepth = 1, 1
	}
	if l.Due == 0 || l.Address == "" || l.Height == 0 || l.Trade == "" || start <= 0 || l.Deadline <= start || monero != (l.Network == "monero") || !monero && l.Network != "litecoin" {
		return nil, errNative
	}
	if monero {
		var result struct {
			In []struct {
				TxID, Type, Address                      string
				Amount, Height, Confirmations, Timestamp uint64
				Locked                                   *bool
				Double                                   *bool      `json:"double_spend_seen"`
				Unlock                                   uint64     `json:"unlock_time"`
				Index                                    SubIndex   `json:"subaddr_index"`
				Indices                                  []SubIndex `json:"subaddr_indices"`
			}
		}
		p := map[string]any{"in": true, "account_index": l.Account, "subaddr_indices": []uint32{l.Minor}, "filter_by_height": true, "min_height": l.Height}
		if read(ctx, "get_transfers", p, &result) != nil {
			return nil, errNative
		}
		for _, v := range result.In {
			if v.Type != "in" || v.Address != l.Address || v.Index != (SubIndex{l.Account, l.Minor}) || len(v.Indices) != 1 || v.Indices[0] != v.Index || (expected != "" && v.TxID != expected) || v.Locked == nil || (!observe && *v.Locked) || v.Double == nil || *v.Double || v.Unlock != 0 || v.Confirmations < uint64(xdepth) || v.Height <= l.Height || v.Timestamp < uint64(start) || v.Timestamp >= uint64(payUntil) || !ValidHash(v.TxID) || v.Amount < l.Due || v.Amount > 1<<63-1 {
				continue
			}
			return &NativeReceipt{Trade: l.Trade, Hash: v.TxID, Received: v.Amount, Height: v.Height}, nil
		}
		return nil, nil
	}
	var coins []struct {
		TxID, Address string
		Amount        json.Number
		Confirmations int
		Safe          bool
	}
	if read(ctx, "listunspent", []any{ldepth, 99999999, []string{l.Address}, false}, &coins) != nil {
		return nil, errNative
	}
	for _, v := range coins {
		if (expected != "" && v.TxID != expected) || !v.Safe || v.Address != l.Address || v.Confirmations < ldepth || !ValidHash(v.TxID) {
			continue
		}
		a, err := decimal.NewFromString(v.Amount.String())
		if err != nil {
			continue
		}
		units, ok := Units(a, 8)
		if !ok || units < l.Due {
			continue
		}
		var tx struct {
			TxID, BlockHash string
			Confirmations   int
			TimeReceived    int64
			Generated       bool
		}
		if read(ctx, "gettransaction", []any{v.TxID, true}, &tx) != nil {
			return nil, errNative
		}
		if tx.TxID != v.TxID || tx.Generated || tx.Confirmations < ldepth || tx.TimeReceived < start || tx.TimeReceived >= payUntil || !ValidHash(tx.BlockHash) {
			continue
		}
		var block struct {
			Time          int64
			Height        uint64
			Confirmations int
			Hash          string
		}
		if read(ctx, "getblockheader", []any{tx.BlockHash}, &block) != nil {
			return nil, errNative
		}
		if window && (block.Time < start || block.Time >= payUntil) {
			continue
		}
		if block.Hash == tx.BlockHash && block.Height > l.Height && block.Confirmations >= ldepth {
			return &NativeReceipt{Trade: l.Trade, Block: tx.BlockHash, Hash: v.TxID, Received: units, Height: block.Height}, nil
		}
	}
	return nil, nil
}

// Issue allocates one new destination. Persist Monero subaddresses before use.
func Issue(ctx context.Context, read Read, monero bool, account uint32) (string, error) {
	if monero {
		var result struct {
			Address string
			Index   uint32 `json:"address_index"`
		}
		if read(ctx, "create_address", map[string]any{"account_index": account, "count": 1}, &result) != nil || result.Index == 0 || result.Address == "" {
			return "", errNative
		}
		var saved map[string]any
		if read(ctx, "store", map[string]any{}, &saved) != nil {
			return "", errNative
		}
		return result.Address, nil
	}
	var addr string
	if read(ctx, "getnewaddress", []string{"epusdt", "bech32"}, &addr) != nil || addr == "" {
		return "", errNative
	}
	return addr, nil
}
