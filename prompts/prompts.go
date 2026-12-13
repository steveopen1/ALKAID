package prompts

import (
	"embed"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

//go:embed *.md
var embedded embed.FS

var (
	once  sync.Once
	texts map[string]string
)

func Text(key string) string {
	once.Do(load)
	return texts[key]
}

func Reset() {
	texts = nil
	once = sync.Once{}
}

func Keys() []string {
	once.Do(load)
	out := make([]string, 0, len(texts))
	for k := range texts {
		out = append(out, k)
	}
	return out
}

func load() {
	texts = map[string]string{}
	for _, dir := range []string{"."} {
		entries, err := embedded.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") {
				continue
			}
			if b, err := embedded.ReadFile(e.Name()); err == nil {
				texts[strings.TrimSuffix(e.Name(), ".md")] = strings.TrimRight(string(b), "\n")
			}
		}
	}
	override := strings.TrimSpace(os.Getenv("ARTEX_PROMPT_DIR"))
	if override == "" {
		return
	}
	items, err := os.ReadDir(override)
	if err != nil {
		return
	}
	for _, it := range items {
		if it.IsDir() || !strings.HasSuffix(it.Name(), ".md") {
			continue
		}
		if b, err := os.ReadFile(filepath.Join(override, it.Name())); err == nil {
			texts[strings.TrimSuffix(it.Name(), ".md")] = strings.TrimRight(string(b), "\n")
		}
	}
}
