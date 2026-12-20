package data

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io"
	"strings"
	"time"

	"github.com/GMWalletApp/epusdt/model/dao"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/GMWalletApp/epusdt/util/totp"
	"gorm.io/gorm"
)

const adminTotpTicketTTL = 5 * time.Minute

func totpCipherKey() ([]byte, error) {
	secret := strings.TrimSpace(GetSettingString(mdb.SettingKeyJwtSecret, ""))
	if secret == "" {
		buf := make([]byte, 32)
		if _, err := rand.Read(buf); err != nil {
			return nil, err
		}
		secret = hex.EncodeToString(buf)
		if err := SetSetting(mdb.SettingGroupSystem, mdb.SettingKeyJwtSecret, secret, mdb.SettingTypeString); err != nil {
			return nil, err
		}
	}
	sum := sha256.Sum256([]byte("epusdt-admin-totp:" + secret))
	return sum[:], nil
}

func encryptTotpSecret(plain string) (string, error) {
	key, err := totpCipherKey()
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, []byte(plain), nil)
	return base64.RawStdEncoding.EncodeToString(sealed), nil
}

func decryptTotpSecret(encoded string) (string, error) {
	key, err := totpCipherKey()
	if err != nil {
		return "", err
	}
	raw, err := base64.RawStdEncoding.DecodeString(encoded)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("invalid totp secret")
	}
	plain, err := gcm.Open(nil, raw[:gcm.NonceSize()], raw[gcm.NonceSize():], nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

func hashTotpTicket(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// BeginAdminTotpSetup stores a new pending secret and returns the plaintext
// secret plus otpauth URL. The secret is not enabled until confirmed.
func BeginAdminTotpSetup(user *mdb.AdminUser) (secret, otpauth string, err error) {
	if user.TotpEnabled {
		return "", "", errors.New("totp already enabled")
	}
	secret, err = totp.GenerateSecret()
	if err != nil {
		return "", "", err
	}
	encoded, err := encryptTotpSecret(secret)
	if err != nil {
		return "", "", err
	}
	if err := dao.Mdb.Model(&mdb.AdminUser{}).Where("id = ?", user.ID).Update("totp_pending", encoded).Error; err != nil {
		return "", "", err
	}
	return secret, totp.OTPAuthURL("GM Pay", user.Username, secret), nil
}

func ConfirmAdminTotpSetup(user *mdb.AdminUser, code string) error {
	if user.TotpEnabled {
		return errors.New("totp already enabled")
	}
	if strings.TrimSpace(user.TotpPending) == "" {
		return errors.New("totp setup required")
	}
	secret, err := decryptTotpSecret(user.TotpPending)
	if err != nil {
		return err
	}
	step, ok := totp.Verify(secret, code, time.Now(), 0)
	if !ok {
		return errors.New("invalid totp")
	}
	return dao.Mdb.Model(&mdb.AdminUser{}).Where("id = ?", user.ID).Updates(map[string]any{
		"totp_enabled":   true,
		"totp_secret":    user.TotpPending,
		"totp_pending":   "",
		"totp_last_step": step,
	}).Error
}

func VerifyAdminTotp(user *mdb.AdminUser, code string) error {
	if !user.TotpEnabled || strings.TrimSpace(user.TotpSecret) == "" {
		return errors.New("totp not enabled")
	}
	secret, err := decryptTotpSecret(user.TotpSecret)
	if err != nil {
		return err
	}
	step, ok := totp.Verify(secret, code, time.Now(), user.TotpLastStep)
	if !ok {
		return errors.New("invalid totp")
	}
	result := dao.Mdb.Model(&mdb.AdminUser{}).Where("id = ? AND totp_last_step < ?", user.ID, step).
		Update("totp_last_step", step)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return errors.New("invalid totp")
	}
	return nil
}

func DisableAdminTotp(userID uint64) error {
	return dao.Mdb.Model(&mdb.AdminUser{}).Where("id = ?", userID).Updates(map[string]any{
		"totp_enabled":    false,
		"totp_secret":     "",
		"totp_pending":    "",
		"totp_last_step":  0,
		"session_version": gorm.Expr("session_version + 1"),
	}).Error
}

func DisableAllAdminTotp() (int64, error) {
	result := dao.Mdb.Model(&mdb.AdminUser{}).Where("totp_enabled = ? OR totp_secret <> '' OR totp_pending <> ''", true).
		Updates(map[string]any{
			"totp_enabled":    false,
			"totp_secret":     "",
			"totp_pending":    "",
			"totp_last_step":  0,
			"session_version": gorm.Expr("session_version + 1"),
		})
	return result.RowsAffected, result.Error
}

func IssueAdminTotpTicket(userID uint64) (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	token := hex.EncodeToString(buf)
	row := mdb.AdminTotpTicket{
		TokenHash: hashTotpTicket(token),
		UserID:    userID,
		ExpiresAt: time.Now().Add(adminTotpTicketTTL).UnixMilli(),
	}
	if err := dao.Mdb.Create(&row).Error; err != nil {
		return "", err
	}
	return token, nil
}

func LookupAdminTotpTicket(token string) (*mdb.AdminTotpTicket, *mdb.AdminUser, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return nil, nil, errors.New("invalid totp ticket")
	}
	var ticket mdb.AdminTotpTicket
	if err := dao.Mdb.Where("token_hash = ?", hashTotpTicket(token)).Limit(1).Find(&ticket).Error; err != nil {
		return nil, nil, err
	}
	if ticket.ID == 0 || ticket.UsedAt != 0 || ticket.ExpiresAt < time.Now().UnixMilli() {
		return nil, nil, errors.New("invalid totp ticket")
	}
	user, err := GetAdminUserByID(ticket.UserID)
	if err != nil {
		return nil, nil, err
	}
	if user.ID == 0 {
		return nil, nil, errors.New("invalid totp ticket")
	}
	return &ticket, user, nil
}

func ConsumeAdminTotpTicket(id uint64) error {
	result := dao.Mdb.Model(&mdb.AdminTotpTicket{}).
		Where("id = ? AND used_at = 0", id).
		Update("used_at", time.Now().UnixMilli())
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return errors.New("invalid totp ticket")
	}
	return nil
}
