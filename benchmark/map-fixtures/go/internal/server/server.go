package server

import (
	"encoding/json"
	"fmt"
)

var started bool

func init() {
	started = true
}

type Handler interface {
	Serve() string
}

type fileHandler struct{ root string }

func (h fileHandler) Serve() string { return h.root }

func (h fileHandler) String() string { return "file:" + h.root }

func (h *fileHandler) UnmarshalJSON(b []byte) error {
	return json.Unmarshal(b, &h.root)
}

func Run() {
	var h Handler = fileHandler{root: "/srv"}
	fmt.Println(h.Serve(), h, started)
}

func unusedHelper() string { return "x" }

func Deprecated() {}
