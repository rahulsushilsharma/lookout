//go:build !agysqlite

package live

import "flag"

func RegisterAgySQLFlag(*flag.FlagSet, *bool) {}

func newAgySQLiteSource(Config) sessionSource { return nil }
