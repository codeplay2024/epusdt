package service

import (
	"encoding/json"
	"github.com/GMWalletApp/epusdt/config"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/GMWalletApp/epusdt/notify"
	"os"
	"path/filepath"
	"time"
)

type WalletHealth struct {
	Managed  bool   `json:"managed"`
	Ready    bool   `json:"ready"`
	Checked  int64  `json:"checked"`
	Height   int64  `json:"height"`
	Target   int64  `json:"target"`
	Reason   string `json:"reason"`
	Switches int    `json:"switches"`
	Nodes    []struct {
		Host   string `json:"host"`
		Height int64  `json:"height"`
		Ms     int    `json:"ms"`
		Role   string `json:"role"`
	} `json:"nodes"`
	Backups     []string `json:"backups"`
	Verified    bool     `json:"verified"`
	BackupError bool     `json:"backupError"`
}

func controlPath(symbol string) string {
	if symbol != "LTC" && symbol != "XMR" || config.RuntimePath == "" {
		return ""
	}
	return filepath.Join(config.RuntimePath, "wallet-control", symbol)
}

func ReadWalletHealth(symbol string) WalletHealth {
	p := controlPath(symbol)
	if p == "" {
		return WalletHealth{}
	}
	if _, err := os.Stat(p); os.IsNotExist(err) {
		var opt struct {
			Managed bool `json:"managed"`
		}
		filename, _ := walletFile(symbol)
		if raw, err := os.ReadFile(filename); err == nil && json.Unmarshal(raw, &opt) == nil && opt.Managed {
			return WalletHealth{Managed: true, Reason: "钱包控制目录缺失"}
		}
		return WalletHealth{}
	}
	var s WalletHealth
	b, err := os.ReadFile(filepath.Join(p, "health.json"))
	now := time.Now().Unix()
	if err != nil || len(b) > 65536 || json.Unmarshal(b, &s) != nil || s.Checked > now+3 || now-s.Checked > 75 {
		return WalletHealth{Managed: true, Reason: "等待钱包心跳或服务离线"}
	}
	s.Managed = true
	if s.Ready && (!s.Verified || s.Height <= 0 || s.Target <= 0 || s.Height < s.Target-2 || s.Height > s.Target+2) {
		s.Ready = false
		s.Reason = "等待同步和备份验证"
	}
	return s
}

func managedReady(network string) bool {
	var symbol string
	switch network {
	case mdb.NetworkLitecoin:
		symbol = "LTC"
	case mdb.NetworkMonero:
		symbol = "XMR"
	default:
		return true
	}
	h := ReadWalletHealth(symbol)
	return !h.Managed || h.Ready
}

func WalletCommand(symbol, action string) error {
	p := controlPath(symbol)
	if p == "" || !ReadWalletHealth(symbol).Managed || !(action == "backup" || symbol == "XMR" && (action == "discover" || action == "check")) {
		return errNative
	}
	path := filepath.Join(p, action)
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	return f.Close()
}

type walletNotice struct {
	last     string
	sent     time.Time
	switches int
}

func (n *walletNotice) check(network string) {
	symbol := "LTC"
	if network == mdb.NetworkMonero {
		symbol = "XMR"
	}
	h := ReadWalletHealth(symbol)
	if !h.Managed {
		return
	}
	state := h.Reason
	if h.BackupError {
		state += "，钱包快照失败"
	}
	if h.Switches > n.switches {
		state += "，已切换远程节点"
	}
	n.switches = h.Switches
	if state == n.last || time.Since(n.sent) < 5*time.Minute {
		return
	}
	if !h.Ready || h.BackupError || n.last != "" || state != h.Reason {
		notify.Dispatch("wallet_health", "EPUSDT "+symbol+" · "+state)
		n.sent = time.Now()
	}
	n.last = state
}
