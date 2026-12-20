package mdb

import "github.com/GMWalletApp/epusdt/internal/nativecheck"

const (
	NetworkLitecoin = "litecoin"
	NetworkMonero   = "monero"
)

func SingleUse(network string) bool { return network == NetworkLitecoin || network == NetworkMonero }

type NativeLease = nativecheck.NativeLease
type NativeReceipt = nativecheck.NativeReceipt
