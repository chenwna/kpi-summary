import base64
import pathlib

HERE = pathlib.Path(__file__).parent
FRONT = HERE / "frontend"
SHARED = HERE / "shared"
OUT = HERE / "绩效KPI自动测算.html"
ROOT_INDEX = HERE / "index.html"

SAFE = ("</script", "<!--", "-->")


def b64_expr(data: bytes, width=120):
    b = base64.b64encode(data).decode("ascii")
    return " +\n".join('"' + b[i:i + width] + '"' for i in range(0, len(b), width))


def inline(html: str, marker: str, body: str) -> str:
    if marker not in html:
        raise SystemExit("index.html 缺少引用：" + marker)
    return html.replace(marker, "<script>\n" + body + "</script>")


def main():
    html = (FRONT / "index.html").read_text(encoding="utf-8")
    css = (FRONT / "src" / "css" / "app.css").read_text(encoding="utf-8")
    config = (SHARED / "config" / "app-config.js").read_text(encoding="utf-8")
    core = (SHARED / "kpi" / "core.js").read_text(encoding="utf-8")
    app = (FRONT / "src" / "js" / "app.js").read_text(encoding="utf-8")
    alias = (FRONT / "src" / "js" / "xlsx-read-alias.js").read_text(encoding="utf-8")
    lib = (FRONT / "src" / "js" / "vendor" / "xlsx.bundle.js").read_bytes()
    lib_read = (FRONT / "src" / "js" / "vendor" / "xlsx-0.20.3.full.min.js").read_bytes()
    ff = (FRONT / "src" / "js" / "vendor" / "fflate.js").read_bytes()

    read_js = ("/* SheetJS 0.20.3 (base64 inline, 仅读取) */\n"
               "(function(){var b=\n" + b64_expr(lib_read) + ";\n"
               "var s=decodeURIComponent(escape(atob(b)));\n"
               "(0,eval)(s);\n})();\n")

    lib_js = ("/* xlsx-js-style 1.2.0 (base64 inline) */\n"
              "(function(){var b=\n" + b64_expr(lib) + ";\n"
              "var s=decodeURIComponent(escape(atob(b)));\n"
              "(0,eval)(s);\n})();\n")

    ff_js = ("/* fflate 0.8.2 (base64 inline) */\n"
             "(function(){var b=\n" + b64_expr(ff) + ";\n"
             "var s=decodeURIComponent(escape(atob(b)));\n"
             "(0,eval)(s);\n})();\n")

    for label, body in (("readlib", read_js), ("lib", lib_js), ("fflate", ff_js),
                        ("alias", alias), ("config", config),
                        ("core", core), ("app", app)):
        for bad in SAFE:
            if bad in body:
                raise SystemExit("%s contains %s" % (label, bad))

    html = html.replace('<link rel="stylesheet" href="src/css/app.css">',
                        "<style>\n" + css + "\n</style>")
    html = inline(html, '<script src="src/js/vendor/xlsx-0.20.3.full.min.js"></script>', read_js)
    html = inline(html, '<script src="src/js/xlsx-read-alias.js"></script>', alias)
    html = inline(html, '<script src="src/js/vendor/xlsx.bundle.js"></script>', lib_js)
    html = inline(html, '<script src="src/js/vendor/fflate.js"></script>', ff_js)
    html = inline(html, '<script src="../shared/config/app-config.js"></script>', config)
    html = inline(html, '<script src="../shared/kpi/core.js"></script>', core)
    html = inline(html, '<script src="src/js/app.js"></script>', app)

    OUT.write_text(html, encoding="utf-8")
    print("built", OUT, len(html.encode("utf-8")))

    ROOT_INDEX.write_text(html, encoding="utf-8")
    print("built", ROOT_INDEX, len(html.encode("utf-8")))


if __name__ == "__main__":
    main()
