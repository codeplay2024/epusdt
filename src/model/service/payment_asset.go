package service

import (
	"github.com/GMWalletApp/epusdt/internal/nativecheck"
	"strings"

	scanner "github.com/GMWalletApp/ChainScanner"
	"github.com/GMWalletApp/epusdt/config"
	"github.com/GMWalletApp/epusdt/model/data"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/GMWalletApp/epusdt/util/constant"
	"github.com/shopspring/decimal"
)

func NativeQuotePlaces(symbol string) int {
	limit := nativecheck.MaxPlaces(symbol)
	n := data.GetSettingInt("native.quote."+symbol, limit)
	if !nativecheck.ValidPlaces(symbol, n) {
		return limit
	}
	return n
}
func ChainTokenReadyForPayment(token mdb.ChainToken) bool {
	if mdb.SingleUse(token.Network) {
		d := nativeDecimals(token.Network, token.Symbol)
		_, err := nativeClient(token.Symbol)
		return managedReady(token.Network) && err == nil && d != 0 && token.ContractAddress == "" && token.Decimals == int(d)
	}
	if strings.TrimSpace(token.Symbol) == "" {
		return false
	}
	if chainTokenRequiresAssetID(token) && strings.TrimSpace(token.ContractAddress) == "" {
		return false
	}
	return true
}

func chainTokenRequiresAssetID(token mdb.ChainToken) bool {
	network := strings.ToLower(strings.TrimSpace(token.Network))
	symbol := strings.ToUpper(strings.TrimSpace(token.Symbol))
	if native := scanner.NativeAsset(network); native != "" {
		return symbol != native
	}
	switch network {
	case mdb.NetworkTron:
		return symbol != "TRX"
	case mdb.NetworkSolana:
		return symbol != "SOL"
	case mdb.NetworkTon:
		return symbol != TonNativeSymbol
	default:
		return true
	}
}

// OnChainTokenAmount prices a new on-chain target using the same minimum
// for checkout discovery, order creation and switching.
func OnChainTokenAmount(amount float64, currency, token string) (decimal.Decimal, error) {
	rate := config.GetRateForCoin(strings.ToLower(token), strings.ToLower(currency))
	if rate <= 0 {
		return decimal.Zero, constant.RateAmountErr
	}
	quoted := decimal.NewFromFloat(amount).Mul(decimal.NewFromFloat(rate))
	if token == "LTC" || token == "XMR" {
		digits := int32(8)
		if token == "XMR" {
			digits = 12
		}
		if !quoted.IsPositive() {
			return decimal.Zero, constant.PayAmountErr
		}
		q := nativecheck.Quote(quoted, NativeQuotePlaces(token))
		if _, ok := nativecheck.Units(q, digits); !ok || !decimal.NewFromFloat(q.InexactFloat64()).Equal(q) {
			return decimal.Zero, constant.PayAmountErr
		}
		return q, nil
	}
	if quoted.LessThan(decimal.NewFromFloat(UsdtMinimumPaymentAmount)) {
		return decimal.Zero, constant.PayAmountErr
	}
	return quoted, nil
}
