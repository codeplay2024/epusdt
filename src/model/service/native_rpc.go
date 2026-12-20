package service

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/GMWalletApp/epusdt/internal/nativecheck"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/go-resty/resty/v2"
	"github.com/shopspring/decimal"
)

var errNative = errors.New("native wallet unavailable or invalid response")

type walletRPC struct {
	endpoint, user, password string
	monero                   bool
	account                  uint32
}

func nativeClient(symbol string) (walletRPC, error) {
	o, err := WalletOptions(symbol)
	if err != nil {
		return walletRPC{}, err
	}
	return makeWalletClient(symbol, o)
}
func makeWalletClient(symbol string, o WalletSettings) (walletRPC, error) {
	endpoint, user, password := o.Endpoint, o.User, o.Password
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "http" || (u.Hostname() != "127.0.0.1" && u.Hostname() != "::1") || u.Port() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || user == "" || password == "" {
		return walletRPC{}, errNative
	}
	if symbol == "XMR" && u.Path != "/json_rpc" || symbol == "LTC" && u.Path != "" && u.Path != "/" && !strings.HasPrefix(u.Path, "/wallet/") {
		return walletRPC{}, errNative
	}
	return walletRPC{endpoint, user, password, symbol == "XMR", o.Account}, nil
}

// The RPC target is operator configuration, never merchant input. Do not log credentials or wallet data.
func (w walletRPC) call(ctx context.Context, method string, params, out any) error {
	client := resty.New().SetTransport(&http.Transport{DisableKeepAlives: true}).SetTimeout(5 * time.Second).SetRedirectPolicy(resty.NoRedirectPolicy())
	if w.monero {
		client.SetDigestAuth(w.user, w.password)
	} else {
		client.SetBasicAuth(w.user, w.password)
	}
	body := map[string]any{"id": "deposit", "method": method, "params": params}
	if w.monero {
		body["jsonrpc"] = "2.0"
	}
	r, err := client.R().SetContext(ctx).SetDoNotParseResponse(true).SetHeader("Content-Type", "application/json").SetBody(body).Post(w.endpoint)
	if err != nil {
		return errNative
	}
	defer r.RawBody().Close()
	if r.StatusCode() != 200 {
		return errNative
	}
	b, err := io.ReadAll(io.LimitReader(r.RawBody(), 2<<20))
	var reply struct {
		ID     string
		Result json.RawMessage
		Error  json.RawMessage
	}
	if err != nil || len(b) >= 2<<20 || json.Unmarshal(b, &reply) != nil || reply.ID != "deposit" || len(reply.Error) > 0 && string(reply.Error) != "null" || string(reply.Result) == "null" || json.Unmarshal(reply.Result, out) != nil {
		return errNative
	}
	return nil
}

func (w walletRPC) bind(ctx context.Context, l *mdb.NativeLease) error {
	if w.monero {
		var h struct{ Height uint64 }
		var addr struct{ Index nativecheck.SubIndex }
		if w.call(ctx, "get_height", map[string]any{}, &h) != nil || h.Height == 0 || w.call(ctx, "get_address_index", map[string]any{"address": l.Address}, &addr) != nil || addr.Index.Minor == 0 {
			return errNative
		}
		l.Account, l.Minor, l.Height = addr.Index.Major, addr.Index.Minor, h.Height-1
		var list struct {
			Addresses []struct {
				Address string
				Used    *bool
			}
		}
		if w.call(ctx, "get_address", map[string]any{"account_index": l.Account, "address_index": []uint32{l.Minor}}, &list) != nil || len(list.Addresses) != 1 || list.Addresses[0].Address != l.Address || list.Addresses[0].Used == nil || *list.Addresses[0].Used {
			return errNative
		}
		return nil
	}
	var info struct {
		Chain           string
		Blocks, Headers uint64
		Syncing         bool `json:"initialblockdownload"`
	}
	var addr struct {
		Address     string
		IsMine      bool
		IsWatchOnly bool
		IsChange    bool
	}
	var received json.Number
	if w.call(ctx, "getblockchaininfo", []any{}, &info) != nil || info.Chain != "main" || info.Syncing || info.Blocks == 0 || info.Headers > info.Blocks+1 ||
		w.call(ctx, "getaddressinfo", []any{l.Address}, &addr) != nil || addr.Address != l.Address || (!addr.IsMine && !addr.IsWatchOnly) || addr.IsChange ||
		w.call(ctx, "getreceivedbyaddress", []any{l.Address, 0}, &received) != nil {
		return errNative
	}
	d, err := decimal.NewFromString(received.String())
	if err != nil || !d.IsZero() {
		return errNative
	}
	l.Height = info.Blocks
	return nil
}
