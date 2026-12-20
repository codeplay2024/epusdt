package mdb

import "github.com/dromara/carbon/v2"

const (
	ApiKeyStatusEnable  = 1
	ApiKeyStatusDisable = 2
)

// ApiKey stores a universal merchant credential (PID + secret) that is
// valid for both EPAY and GMPAY payment flows. Identification at
// request time is always by PID; the gateway flow is chosen by the
// route (not by any property of the row).
type ApiKey struct {
	Name        string `gorm:"column:name;size:128" json:"name" example:"My API Key"`
	Pid         string `gorm:"column:pid;size:128;uniqueIndex:api_keys_pid_uindex" json:"pid" example:"1000"`
	SecretKey   string `gorm:"column:secret_key;size:255" json:"-"`
	IpWhitelist string `gorm:"column:ip_whitelist;type:text" json:"ip_whitelist" example:"192.168.1.0/24,10.0.0.1"`
	NotifyUrl   string `gorm:"column:notify_url;size:512" json:"notify_url" example:"https://example.com/notify"`
	// all = 使用全部未单独分配的地址和已启用币种；custom = 仅使用本密钥勾选的地址和币种。
	AssetScope string `gorm:"column:asset_scope;size:16;default:all" json:"asset_scope" enums:"all,custom" example:"all"`
	// 状态 1=启用 2=禁用
	Status     int         `gorm:"column:status;default:1" json:"status" enums:"1,2" example:"1"`
	CallCount  int64       `gorm:"column:call_count;default:0" json:"call_count" example:"342"`
	LastUsedAt carbon.Time `gorm:"column:last_used_at" json:"last_used_at" example:"2026-04-16 12:00:00"`
	BaseModel
}

func (a *ApiKey) TableName() string {
	return "api_keys"
}

const (
	ApiKeyScopeAll    = "all"
	ApiKeyScopeCustom = "custom"
)

// ApiKeyWallet binds one receiving wallet to one custom-scope API key.
// A wallet can belong to at most one custom key.
type ApiKeyWallet struct {
	ApiKeyID uint64 `gorm:"column:api_key_id;uniqueIndex:api_key_wallet_uindex;not null" json:"api_key_id"`
	WalletID uint64 `gorm:"column:wallet_id;uniqueIndex:api_key_wallet_wallet_uindex;not null" json:"wallet_id"`
}

func (ApiKeyWallet) TableName() string { return "api_key_wallets" }

// ApiKeyAsset binds one network+token pair to one custom-scope API key.
type ApiKeyAsset struct {
	ApiKeyID uint64 `gorm:"column:api_key_id;uniqueIndex:api_key_asset_uindex;not null" json:"api_key_id"`
	Network  string `gorm:"column:network;size:32;uniqueIndex:api_key_asset_uindex;not null" json:"network"`
	Token    string `gorm:"column:token;size:32;uniqueIndex:api_key_asset_uindex;not null" json:"token"`
}

func (ApiKeyAsset) TableName() string { return "api_key_assets" }

// CallbackSigningKey is an immutable credential version, shared by orders
// created with the same merchant key. It is never used for authentication.
type CallbackSigningKey struct {
	ID          uint64 `gorm:"primaryKey" json:"-"`
	Fingerprint string `gorm:"size:64;uniqueIndex;not null" json:"-"`
	ApiKeyID    uint64 `gorm:"column:api_key_id;not null" json:"-"`
	Pid         string `gorm:"size:128;not null" json:"-"`
	SecretKey   string `gorm:"size:255;not null" json:"-"`
}

func (CallbackSigningKey) TableName() string {
	return "callback_signing_keys"
}
