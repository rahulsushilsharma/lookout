// Package web holds the dashboard frontend, embedded into the lookout binary.
package web

import "embed"

//go:embed index.html manifest.webmanifest three.min.js dist
var FS embed.FS
