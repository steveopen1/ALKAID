package db

import "strings"

func splitSQLStatements(src string) []string {
	var out []string
	var cur strings.Builder
	inDollar := false
	dollarTag := ""
	runes := []rune(src)
	for i := 0; i < len(runes); i++ {
		c := runes[i]
		if inDollar {
			cur.WriteRune(c)
			if c == '$' {
				tail := "$" + dollarTag + "$"
				r := []rune(tail)
				if i-len(r)+1 >= 0 && string(runes[i-len(r)+1:i+1]) == tail {
					inDollar = false
					dollarTag = ""
				}
			}
			continue
		}
		switch c {
		case '-':
			if i+1 < len(runes) && runes[i+1] == '-' {
				for i < len(runes) && runes[i] != '\n' {
					cur.WriteRune(runes[i])
					i++
				}
				if i < len(runes) {
					cur.WriteRune('\n')
				}
				continue
			}
		case '/':
			if i+1 < len(runes) && runes[i+1] == '*' {
				cur.WriteString("/*")
				i += 2
				for i < len(runes) && !(runes[i] == '*' && i+1 < len(runes) && runes[i+1] == '/') {
					cur.WriteRune(runes[i])
					i++
				}
				cur.WriteString("*/")
				i++
				continue
			}
		case '\'':
			cur.WriteRune(c)
			i++
			for i < len(runes) {
				cur.WriteRune(runes[i])
				if runes[i] == '\'' {
					if i+1 < len(runes) && runes[i+1] == '\'' {
						i++
						cur.WriteRune(runes[i])
					} else {
						break
					}
				}
				i++
			}
			continue
		case '"':
			cur.WriteRune(c)
			i++
			for i < len(runes) {
				cur.WriteRune(runes[i])
				if runes[i] == '"' {
					break
				}
				i++
			}
			continue
		case '$':
			j := i + 1
			for j < len(runes) && (runes[j] == '_' || runes[j] >= 'a' && runes[j] <= 'z' || runes[j] >= 'A' && runes[j] <= 'Z' || runes[j] >= '0' && runes[j] <= '9') {
				j++
			}
			if j < len(runes) && runes[j] == '$' {
				inDollar = true
				dollarTag = string(runes[i+1 : j])
				cur.WriteString(string(runes[i : j+1]))
				i = j
				continue
			}
		case ';':
			if stmt := strings.TrimSpace(cur.String()); stmt != "" {
				out = append(out, stmt)
			}
			cur.Reset()
			continue
		}
		cur.WriteRune(c)
	}
	if stmt := strings.TrimSpace(cur.String()); stmt != "" {
		out = append(out, stmt)
	}
	return out
}

func isDataStatement(stmt string) bool {
	s := strings.TrimSpace(stmt)
	for {
		switch {
		case strings.HasPrefix(s, "--"):
			if i := strings.IndexByte(s, '\n'); i >= 0 {
				s = strings.TrimSpace(s[i+1:])
				continue
			}
			return false
		case strings.HasPrefix(s, "/*"):
			if i := strings.Index(s, "*/"); i >= 0 {
				s = strings.TrimSpace(s[i+2:])
				continue
			}
			return false
		}
		break
	}
	up := strings.ToUpper(s)
	for _, kw := range []string{"UPDATE ", "INSERT ", "DELETE ", "WITH "} {
		if strings.HasPrefix(up, kw) {
			return true
		}
	}
	return false
}
