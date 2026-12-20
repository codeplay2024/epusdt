package service

import (
	"context"
	"errors"
	"time"

	"github.com/GMWalletApp/epusdt/internal/nativecheck"

	"github.com/GMWalletApp/epusdt/config"
	"github.com/GMWalletApp/epusdt/model/dao"
	"github.com/GMWalletApp/epusdt/model/data"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/GMWalletApp/epusdt/model/request"
	"github.com/GMWalletApp/epusdt/util/constant"
	"github.com/GMWalletApp/epusdt/util/log"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

func checkoutDeadline(o *mdb.Orders) int64 {
	if mdb.SingleUse(o.Network) && o.CreateResponseExpiresAt > 0 {
		return o.CreateResponseExpiresAt * 1000
	}
	return o.CreatedAt.AddMinutes(config.GetOrderExpirationTime()).TimestampMilli()
}
func nativeDecimals(network, token string) int32 {
	if network == mdb.NetworkLitecoin && token == "LTC" {
		return 8
	}
	if network == mdb.NetworkMonero && token == "XMR" {
		return 12
	}
	return 0
}
func reserveNative(trade, network, token string, amount float64, wallets []mdb.WalletAddress) (walletReservation, error) {
	if !managedReady(network) {
		return walletReservation{}, errNative
	}
	due, ok := nativecheck.Units(decimal.NewFromFloat(amount), nativeDecimals(network, token))
	if !ok {
		return walletReservation{}, constant.PayAmountErr
	}
	asset, err := ensureEnabledOrderAsset(network, token)
	if err != nil {
		return walletReservation{}, err
	}
	if asset.MinAmount > 0 && decimal.NewFromFloat(amount).LessThan(decimal.NewFromFloat(asset.MinAmount)) {
		return walletReservation{}, constant.PayAmountErr
	}
	rpc, err := nativeClient(token)
	if err != nil {
		return walletReservation{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	for _, addr := range wallets {
		if addr.Network != network {
			continue
		}
		if addr.Source == mdb.WalletSourceRPC {
			generated, err := nativecheck.Issue(ctx, rpc.call, rpc.monero, rpc.account)
			if err != nil {
				return walletReservation{}, errNative
			}
			addr.Address = generated
		}
		if _, err := data.ReceivingAddress(network, addr.Address); err != nil {
			continue
		}
		lease := &mdb.NativeLease{Network: network, Address: addr.Address, Trade: trade, Due: due}
		if err := rpc.bind(ctx, lease); err != nil {
			if ctx.Err() != nil {
				return walletReservation{}, errNative
			}
			continue
		}
		if rpc.monero && addr.Source == mdb.WalletSourceRPC && lease.Account != rpc.account {
			return walletReservation{}, errNative
		}
		lease.WalletID = addr.ID
		if data.GetWalletAllocateMode() == mdb.WalletAllocateModeSequential {
			lastSequentialWalletID.Store(network, addr.ID)
		}
		return walletReservation{WalletAddress: addr, amount: amount, lease: lease}, nil
	}
	return walletReservation{}, constant.NotAvailableWalletAddress
}

// The permanent lease and the order commit together, including cashier switches.
func (r walletReservation) commit(save func(*gorm.DB) error) error {
	return data.WithReceivingWallet(r.ID, func(tx *gorm.DB) error {
		if err := save(tx); err != nil {
			return err
		}
		if r.lease != nil && !managedReady(r.lease.Network) {
			return errNative
		}
		if r.lease == nil {
			return nil
		}
		var o mdb.Orders
		if err := tx.Where("trade_id = ?", r.lease.Trade).Take(&o).Error; err != nil {
			return err
		}
		var key mdb.ApiKey
		if o.ApiKeyID != 0 {
			if err := tx.Where("id = ?", o.ApiKeyID).Take(&key).Error; err != nil {
				return err
			}
		}
		if o.ApiKeyID != 0 && key.Status != mdb.ApiKeyStatusEnable {
			return constant.OrderApiKeyUnavailableErr
		}
		var count int64
		if r.Source == mdb.WalletSourceRPC {
			// Never draw from another PID's preallocated manual address pool.
			if err := tx.Unscoped().Model(&mdb.WalletAddress{}).Where("network = ? AND address = ?", r.Network, r.Address).Count(&count).Error; err != nil || count != 0 {
				return constant.NotAvailableWalletAddress
			}
		}
		if err := tx.Model(&mdb.ApiKeyWallet{}).Where("wallet_id = ?", r.ID).Count(&count).Error; err != nil {
			return err
		}
		if o.ApiKeyID == 0 || data.ApiKeyUsesAllAssets(&key) {
			if count != 0 {
				return constant.NotAvailableWalletAddress
			}
		} else {
			if err := tx.Model(&mdb.ApiKeyWallet{}).Where("wallet_id = ? AND api_key_id = ?", r.ID, key.ID).Count(&count).Error; err != nil || count != 1 {
				return constant.NotAvailableWalletAddress
			}
			if err := tx.Model(&mdb.ApiKeyAsset{}).Where("network = ? AND token = ? AND api_key_id = ?", o.Network, o.Token, key.ID).Count(&count).Error; err != nil || count != 1 {
				return constant.SupportedAssetNotFound
			}
		}
		r.lease.Deadline = o.CreatedAt.StdTime().Add(config.GetOrderExpirationTimeDuration()).Unix()
		if o.CreateResponseExpiresAt > 0 {
			r.lease.Deadline = o.CreateResponseExpiresAt
		}
		if r.lease.Deadline <= time.Now().Unix() || o.ReceiveAddress != r.Address || o.Network != r.Network {
			return constant.OrderStatusConflict
		}
		return tx.Create(r.lease).Error
	})
}

func recordNative(tx *gorm.DB, o mdb.Orders, hash string, proof *mdb.NativeReceipt) error {
	if !mdb.SingleUse(o.Network) {
		if proof != nil {
			return errNative
		}
		return nil
	}
	if !managedReady(o.Network) || proof == nil || proof.Hash != hash || proof.Trade != o.TradeId || !nativecheck.ValidHash(hash) || o.Status != mdb.StatusWaitPay || !isOnChainOrder(o.PayProvider) {
		return errNative
	}
	var l mdb.NativeLease
	if err := tx.Where("trade = ?", o.TradeId).Take(&l).Error; err != nil {
		return err
	}
	units, ok := nativecheck.Units(decimal.NewFromFloat(o.ActualAmount), nativeDecimals(o.Network, o.Token))
	if !ok || l.Due != units || l.Address != o.ReceiveAddress || l.Network != o.Network || proof.Received < units || proof.Height <= l.Height || time.Now().Unix() >= l.Deadline {
		return errNative
	}
	if (o.CallbackVersion == 3 || o.CallbackVersion == 4) && (!validObservation(o, l, proof) || time.Now().Unix() >= o.ConfirmUntil) {
		return errNative
	}
	if o.CallbackVersion == 4 {
		now := time.Now().Unix()
		if now < o.NativeSeenAt || now >= o.ConfirmUntil {
			return errNative
		}
		res := tx.Model(&mdb.Orders{}).Where("id=? AND status=? AND native_confirmed_at=0 AND native_seen_hash=?", o.ID, mdb.StatusWaitPay, hash).UpdateColumn("native_confirmed_at", now)
		if res.Error != nil || res.RowsAffected != 1 {
			return errNative
		}
	}
	return tx.Create(proof).Error
}

func RunNativePayments(ctx context.Context, network string) {
	var notice walletNotice
	for ctx.Err() == nil {
		notice.check(network)
		interval := 20
		chain, err := data.GetChainByNetwork(network)
		if err == nil && chain != nil && chain.Enabled && managedReady(network) {
			interval = max(5, chain.ScanIntervalSec)
			err = pollNative(ctx, *chain)
		}
		if err != nil && ctx.Err() == nil {
			log.Sugar.Warnf("[native] %s wallet or payment verification unavailable", network)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Duration(interval) * time.Second):
		}
	}
}
func pollNative(ctx context.Context, chain mdb.Chain) error {
	// Limit RPC activity to outstanding leases. Do not scan unrelated wallet history.
	var leases []mdb.NativeLease
	err := dao.Mdb.Where("network = ? AND deadline > ? AND trade IN (?)", chain.Network, time.Now().Unix(), dao.Mdb.Model(&mdb.Orders{}).Select("trade_id").Where("network = ? AND status = ?", chain.Network, mdb.StatusWaitPay)).Order("deadline").Find(&leases).Error
	if err != nil {
		return err
	}
	var failed error
	for _, l := range leases {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		var o mdb.Orders
		if err := dao.Mdb.Where("trade_id = ?", l.Trade).Take(&o).Error; err != nil {
			return err
		}
		if o.Status != mdb.StatusWaitPay || o.Network != chain.Network || o.ReceiveAddress != l.Address || nativeDecimals(o.Network, o.Token) == 0 {
			continue
		}
		rpc, err := nativeClient(o.Token)
		if err != nil {
			return err
		}
		var proof *mdb.NativeReceipt
		if o.CallbackVersion == 3 || o.CallbackVersion == 4 {
			proof, err = nativecheck.WindowEvidence(ctx, rpc.call, rpc.monero, l, chain.MinConfirmations, o.CreatedAt.Timestamp(), o.CreateResponseExpiresAt, o.NativeSeenHash)
			if err == nil && proof != nil && o.NativeSeenAt == 0 {
				if saveErr := observeTransfer(o, l, proof); saveErr != nil {
					failed = saveErr
				}
				continue
			}
		} else {
			proof, err = nativecheck.Payment(ctx, rpc.call, rpc.monero, l, chain.MinConfirmations, o.CreatedAt.Timestamp())
		}
		if err != nil {
			failed = err
			continue
		}
		if proof == nil {
			continue
		}
		err = processWithProof(&request.OrderProcessingRequest{TradeId: l.Trade, BlockTransactionId: proof.Hash}, []int{mdb.StatusWaitPay}, proof)
		if err != nil && !errors.Is(err, constant.OrderStatusConflict) {
			failed = err
		}
	}
	return failed
}

func validObservation(o mdb.Orders, l mdb.NativeLease, p *mdb.NativeReceipt) bool {
	return o.NativeSeenAt >= o.CreatedAt.Timestamp() && o.NativeSeenAt < o.CreateResponseExpiresAt && o.CreateResponseExpiresAt < o.ConfirmUntil && l.Deadline == o.ConfirmUntil && o.NativeSeenHash == p.Hash && o.NativeSeenHeight == p.Height && o.NativeSeenBlock == p.Block
}

// Only a locally observed, mined transfer can extend its own immutable lease.
func observeTransfer(o mdb.Orders, l mdb.NativeLease, p *mdb.NativeReceipt) error {
	return dao.Mdb.Transaction(func(tx *gorm.DB) error {
		now := time.Now().Unix()
		if now < o.CreatedAt.Timestamp() || now >= l.Deadline || l.Deadline != o.CreateResponseExpiresAt || o.ConfirmUntil <= l.Deadline || !managedReady(l.Network) || p.Received < l.Due || p.Height <= l.Height || p.Trade != o.TradeId || !nativecheck.ValidHash(p.Hash) {
			return errNative
		}
		res := tx.Model(&mdb.Orders{}).Where("id=? AND status=? AND callback_version IN (3,4) AND native_seen_at=0 AND create_response_expires_at>? AND confirm_until=?", o.ID, mdb.StatusWaitPay, now, o.ConfirmUntil).Updates(map[string]any{"native_seen_at": now, "native_seen_hash": p.Hash, "native_seen_height": p.Height, "native_seen_block": p.Block})
		if res.Error != nil || res.RowsAffected != 1 {
			return errNative
		}
		res = tx.Model(&mdb.NativeLease{}).Where("trade=? AND deadline=?", l.Trade, l.Deadline).Update("deadline", o.ConfirmUntil)
		if res.Error != nil || res.RowsAffected != 1 || time.Now().Unix() >= l.Deadline {
			return errNative
		}
		return nil
	})
}
