package mdb

// AdminLoginTicket is a one-time admin console entry link. Only the SHA-256
// of the token is stored. Times are Unix milliseconds; UsedAt is 0 until the
// ticket is redeemed.
type AdminLoginTicket struct {
	ID        uint64 `gorm:"column:id;primaryKey;autoIncrement" json:"-"`
	TokenHash string `gorm:"column:token_hash;size:64;uniqueIndex:admin_login_tickets_token_hash_uindex" json:"-"`
	ExpiresAt int64  `gorm:"column:expires_at;not null;index" json:"-"`
	UsedAt    int64  `gorm:"column:used_at;not null;default:0" json:"-"`
}

func (t *AdminLoginTicket) TableName() string {
	return "admin_login_tickets"
}
