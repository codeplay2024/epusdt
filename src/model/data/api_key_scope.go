package data

import (
	"strings"

	"github.com/GMWalletApp/epusdt/model/dao"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/GMWalletApp/epusdt/util/constant"
	"gorm.io/gorm"
)

func ApiKeyUsesAllAssets(key *mdb.ApiKey) bool {
	if key == nil {
		return true
	}
	if key.ID == 0 {
		return false
	}
	scope := strings.ToLower(strings.TrimSpace(key.AssetScope))
	return scope == "" || scope == mdb.ApiKeyScopeAll
}

func loadApiKeyForScope(apiKeyID uint64) (*mdb.ApiKey, error) {
	if apiKeyID == 0 {
		return nil, nil
	}
	key, err := GetApiKeyByID(apiKeyID)
	if err != nil {
		return nil, err
	}
	if key.ID == 0 {
		return nil, constant.OrderApiKeyUnavailableErr
	}
	return key, nil
}

func NormalizeApiKeyScope(scope string) string {
	if strings.EqualFold(strings.TrimSpace(scope), mdb.ApiKeyScopeCustom) {
		return mdb.ApiKeyScopeCustom
	}
	return mdb.ApiKeyScopeAll
}

func ListApiKeyWalletIDs(apiKeyID uint64) ([]uint64, error) {
	var ids []uint64
	err := dao.Mdb.Model(&mdb.ApiKeyWallet{}).Where("api_key_id = ?", apiKeyID).Pluck("wallet_id", &ids).Error
	return ids, err
}

func ListApiKeyAssets(apiKeyID uint64) ([]mdb.ApiKeyAsset, error) {
	var rows []mdb.ApiKeyAsset
	err := dao.Mdb.Where("api_key_id = ?", apiKeyID).Order("network ASC, token ASC").Find(&rows).Error
	return rows, err
}

func boundWalletIDs() (map[uint64]uint64, error) {
	var rows []mdb.ApiKeyWallet
	if err := dao.Mdb.Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make(map[uint64]uint64, len(rows))
	for _, row := range rows {
		out[row.WalletID] = row.ApiKeyID
	}
	return out, nil
}

// WalletsForApiKey returns enabled wallets this merchant may receive on.
// Custom keys only see wallets bound to them. Unrestricted keys see wallets
// that are not bound to any custom key.
func WalletsForApiKey(apiKeyID uint64, network string) ([]mdb.WalletAddress, error) {
	wallets, err := GetAvailableWalletAddressByNetwork(network)
	if err != nil {
		return nil, err
	}
	key, err := loadApiKeyForScope(apiKeyID)
	if err != nil {
		return nil, err
	}
	bound, err := boundWalletIDs()
	if err != nil {
		return nil, err
	}
	out := make([]mdb.WalletAddress, 0, len(wallets))
	for _, wallet := range wallets {
		owner, taken := bound[wallet.ID]
		if ApiKeyUsesAllAssets(key) {
			if taken {
				continue
			}
		} else if !taken || owner != apiKeyID {
			continue
		}
		out = append(out, wallet)
	}
	return out, nil
}

func ApiKeyAllowsAsset(apiKeyID uint64, network, token string) (bool, error) {
	if apiKeyID == 0 {
		return true, nil
	}
	key, err := loadApiKeyForScope(apiKeyID)
	if err != nil {
		return false, err
	}
	if ApiKeyUsesAllAssets(key) {
		return true, nil
	}
	network = strings.ToLower(strings.TrimSpace(network))
	token = strings.ToUpper(strings.TrimSpace(token))
	var count int64
	err = dao.Mdb.Model(&mdb.ApiKeyAsset{}).
		Where("api_key_id = ? AND network = ? AND token = ?", apiKeyID, network, token).
		Count(&count).Error
	return count > 0, err
}

func ReplaceApiKeyScope(apiKeyID uint64, scope string, walletIDs []uint64, assets []mdb.ApiKeyAsset) error {
	scope = NormalizeApiKeyScope(scope)
	return dao.Mdb.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&mdb.ApiKey{}).Where("id = ?", apiKeyID).Update("asset_scope", scope).Error; err != nil {
			return err
		}
		if err := tx.Where("api_key_id = ?", apiKeyID).Delete(&mdb.ApiKeyWallet{}).Error; err != nil {
			return err
		}
		if err := tx.Where("api_key_id = ?", apiKeyID).Delete(&mdb.ApiKeyAsset{}).Error; err != nil {
			return err
		}
		if scope != mdb.ApiKeyScopeCustom {
			return nil
		}
		if len(walletIDs) == 0 || len(assets) == 0 {
			return constant.ApiKeyScopeErr
		}
		seenWallet := map[uint64]struct{}{}
		for _, walletID := range walletIDs {
			if walletID == 0 {
				return constant.ApiKeyScopeErr
			}
			if _, ok := seenWallet[walletID]; ok {
				continue
			}
			seenWallet[walletID] = struct{}{}
			var wallet mdb.WalletAddress
			if err := tx.Limit(1).Find(&wallet, walletID).Error; err != nil {
				return err
			}
			if wallet.ID == 0 {
				return constant.WalletNotFoundErr
			}
			var owner mdb.ApiKeyWallet
			if err := tx.Where("wallet_id = ?", walletID).Limit(1).Find(&owner).Error; err != nil {
				return err
			}
			if owner.WalletID != 0 && owner.ApiKeyID != apiKeyID {
				return constant.ApiKeyWalletBoundErr
			}
			if err := tx.Create(&mdb.ApiKeyWallet{ApiKeyID: apiKeyID, WalletID: walletID}).Error; err != nil {
				return err
			}
		}
		seenAsset := map[string]struct{}{}
		for _, asset := range assets {
			network := strings.ToLower(strings.TrimSpace(asset.Network))
			token := strings.ToUpper(strings.TrimSpace(asset.Token))
			if network == "" || token == "" {
				return constant.ApiKeyScopeErr
			}
			id := network + "/" + token
			if _, ok := seenAsset[id]; ok {
				continue
			}
			seenAsset[id] = struct{}{}
			if err := tx.Create(&mdb.ApiKeyAsset{ApiKeyID: apiKeyID, Network: network, Token: token}).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func DeleteApiKeyScope(apiKeyID uint64) error {
	return dao.Mdb.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("api_key_id = ?", apiKeyID).Delete(&mdb.ApiKeyWallet{}).Error; err != nil {
			return err
		}
		return tx.Where("api_key_id = ?", apiKeyID).Delete(&mdb.ApiKeyAsset{}).Error
	})
}
