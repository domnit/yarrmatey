// Package webapp embeds the built app, so a release is one file.
package webapp

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var dist embed.FS

// Files is the built app. Run "make web" to fill it.
func Files() fs.FS {
	f, _ := fs.Sub(dist, "dist")
	return f
}
