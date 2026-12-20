package mdb

// AdminTotpTicket is a short-lived login challenge issued after a correct
// password when the admin account has TOTP enabled. Only the SHA-256 of the
// ticket is stored.
type AdminTotpTicket struct {
	ID        uint64 `gorm:"column:id;primaryKey;autoIncrement" json:"-"`
	TokenHash string `gorm:"column:token_hash;size:64;uniqueIndex:admin_totp_tickets_token_hash_uindex" json:"-"`
	UserID    uint64 `gorm:"column:user_id;not null;index" json:"-"`
	ExpiresAt int64  `gorm:"column:expires_at;not null;index" json:"-"`
	UsedAt    int64  `gorm:"column:used_at;not null;default:0" json:"-"`
}

func (t *AdminTotpTicket) TableName() string {
	return "admin_totp_tickets"
}
