package service

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/GMWalletApp/epusdt/config"
	"github.com/GMWalletApp/epusdt/model/dao"
	"github.com/GMWalletApp/epusdt/model/mdb"
)

type WalletSettings struct {
	Managed  bool   `json:"managed,omitempty"`
	Endpoint string `json:"endpoint"`
	User     string `json:"user"`
	Password string `json:"password,omitempty"`
	Account  uint32 `json:"account"`
}

var ErrWalletBusy = errors.New("wallet has unpaid orders")

func walletFile(symbol string) (string, error) {
	if symbol != "LTC" && symbol != "XMR" || config.RuntimePath == "" {
		return "", errNative
	}
	return filepath.Join(config.RuntimePath, "native-"+symbol+".json"), nil
}
func WalletOptions(symbol string) (WalletSettings, error) {
	var o WalletSettings
	p, err := walletFile(symbol)
	if err != nil {
		return o, err
	}
	raw, err := os.ReadFile(p)
	if errors.Is(err, os.ErrNotExist) {
		if ReadWalletHealth(symbol).Managed {
			return WalletSettings{}, errNative
		}
		o.Endpoint, o.User, o.Password = config.NativeRPC(symbol)
		return o, nil
	}
	if err != nil || json.Unmarshal(raw, &o) != nil {
		return WalletSettings{}, errNative
	}
	if o.Managed != ReadWalletHealth(symbol).Managed {
		return WalletSettings{}, errNative
	}
	return o, nil
}

// Require fresh credentials on every change. Never forward a previously saved
// password to a replacement endpoint, including other services on loopback.
func SaveWalletOptions(ctx context.Context, symbol string, o WalletSettings) error {
	if ReadWalletHealth(symbol).Managed {
		return errNative
	}
	path, err := walletFile(symbol)
	if err != nil {
		return err
	}
	o.User = strings.TrimSpace(o.User)
	o.Managed = false
	o.Endpoint = strings.TrimSpace(o.Endpoint)
	if len(o.Endpoint) > 512 || len(o.User) > 128 || len(o.Password) > 1024 || strings.ContainsAny(o.User, ":\r\n") || o.Account > 2147483647 {
		return errNative
	}
	client, err := makeWalletClient(symbol, o)
	if err != nil {
		return err
	}
	network, idx := mdb.NetworkLitecoin, 0
	if symbol == "XMR" {
		network, idx = mdb.NetworkMonero, 1
	}
	// Probe only read-only methods. Creating a source does not allocate an invoice.
	if client.monero {
		var addr struct{ Address string }
		if client.call(ctx, "get_address", map[string]any{"account_index": o.Account, "address_index": []uint32{0}}, &addr) != nil || addr.Address == "" {
			return errNative
		}
	} else {
		var chain struct{ Chain string }
		var wallet struct{ WalletName *string }
		if client.call(ctx, "getblockchaininfo", []any{}, &chain) != nil || chain.Chain != "main" || client.call(ctx, "getwalletinfo", []any{}, &wallet) != nil || wallet.WalletName == nil {
			return errNative
		}
	}
	gCreateTransactionLock.Lock()
	defer gCreateTransactionLock.Unlock()
	nativeAllocation[idx].Lock()
	defer nativeAllocation[idx].Unlock()
	var count int64
	if err := dao.Mdb.Model(&mdb.NativeLease{}).Where("network = ? AND deadline > ? AND trade IN (?)", network, time.Now().Unix(), dao.Mdb.Model(&mdb.Orders{}).Select("trade_id").Where("network = ? AND status = ?", network, mdb.StatusWaitPay)).Count(&count).Error; err != nil {
		return err
	}
	if count != 0 {
		return ErrWalletBusy
	}
	f, err := os.CreateTemp(config.RuntimePath, ".rpc-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(o)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil || closeErr != nil {
		return errNative
	}
	return os.Rename(f.Name(), path)
}
