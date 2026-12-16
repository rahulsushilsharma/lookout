//go:build !agysqlite

package live

func RegisterAgySQLFlag(*bool) {}

func newAgySQLiteSource(Config) sessionSource { return nil }
