// Package web holds the dashboard frontend, embedded into the lookout binary.
package web

import "embed"

//go:embed index.html *.js ui.css manifest.webmanifest
var FS embed.FS
