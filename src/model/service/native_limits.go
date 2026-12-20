package service

import (
	"encoding/json"
	"github.com/GMWalletApp/epusdt/model/data"
	"github.com/GMWalletApp/epusdt/model/mdb"
)

type NativeWindows struct {
	LTC     int `json:"ltc"`
	LTCWait int `json:"ltc_wait"`
	XMR     int `json:"xmr"`
	XMRWait int `json:"xmr_wait"`
}

const windowKey = "native.recharge.windows"

func (s NativeWindows) valid() bool {
	for _, m := range []int{s.LTC, s.LTCWait, s.XMR, s.XMRWait} {
		if m < 30 || m > 1440 {
			return false
		}
	}
	return true
}
func ReadWindows() (NativeWindows, error) {
	raw := data.GetSettingString(windowKey, "")
	if raw == "" {
		return NativeWindows{60, 60, 90, 90}, nil
	}
	var w NativeWindows
	if json.Unmarshal([]byte(raw), &w) != nil || !w.valid() {
		return w, errNative
	}
	return w, nil
}
func SaveWindows(w NativeWindows) error {
	if !w.valid() {
		return errNative
	}
	b, err := json.Marshal(w)
	if err != nil {
		return err
	}
	return data.SetSetting(mdb.SettingGroupSystem, windowKey, string(b), mdb.SettingTypeJSON)
}
