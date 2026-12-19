package data

import (
	"time"

	"github.com/GMWalletApp/epusdt/model/dao"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"gorm.io/gorm"
)

// CreateAdminLoginTicket stores a new ticket and purges expired or used ones.
func CreateAdminLoginTicket(tokenHash string, expiresAt time.Time) error {
	now := time.Now().UnixMilli()
	return dao.Mdb.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("expires_at <= ? OR used_at <> 0", now).Delete(&mdb.AdminLoginTicket{}).Error; err != nil {
			return err
		}
		return tx.Create(&mdb.AdminLoginTicket{TokenHash: tokenHash, ExpiresAt: expiresAt.UnixMilli()}).Error
	})
}

// AdminLoginTicketUsable reports whether the ticket exists, is unused and has
// not expired, without consuming it.
func AdminLoginTicketUsable(tokenHash string, now time.Time) (bool, error) {
	var count int64
	err := dao.Mdb.Model(&mdb.AdminLoginTicket{}).
		Where("token_hash = ? AND used_at = 0 AND expires_at > ?", tokenHash, now.UnixMilli()).
		Count(&count).Error
	return count == 1, err
}

// RedeemAdminLoginTicket atomically consumes an unused, unexpired ticket.
func RedeemAdminLoginTicket(tokenHash string, now time.Time) (bool, error) {
	res := dao.Mdb.Model(&mdb.AdminLoginTicket{}).
		Where("token_hash = ? AND used_at = 0 AND expires_at > ?", tokenHash, now.UnixMilli()).
		Update("used_at", now.UnixMilli())
	return res.RowsAffected == 1, res.Error
}
