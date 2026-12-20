/* INVELTA — dependency-free Markdown renderer for assistant replies.
   ES5 only (old Android WebView), no innerHTML from untrusted text: every piece of
   raw text is HTML-escaped before it reaches the DOM. Raw HTML in the model output
   is shown literally, never interpreted. Links become <a data-md-href> handled by
   the app (opened through the native bridge), only http/https/mailto are allowed. */
(function (root) {
  "use strict";

  function escapeHtml(s) {
    return String(s === undefined || s === null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    var u = String(url || "").replace(/[\u0000-\u001f\s]+/g, "").trim();
    if (/^https?:\/\//i.test(u) || /^mailto:/i.test(u)) return u;
    return "";
  }

  function repeat(ch, n) {
    var out = "";
    for (var i = 0; i < n; i++) out += ch;
    return out;
  }

  // ---------------------------------------------------------------- inline
  function inline(src) {
    var out = "";
    var i = 0;
    var n = src.length;

    while (i < n) {
      var ch = src.charAt(i);

      // backslash escape of an ASCII punctuation char
      if (ch === "\\" && i + 1 < n && /[\\`*_{}\[\]()#+\-.!~>|]/.test(src.charAt(i + 1))) {
        out += escapeHtml(src.charAt(i + 1));
        i += 2;
        continue;
      }

      // inline code: `...` or ``...``
      if (ch === "`") {
        var ticks = 0;
        while (i + ticks < n && src.charAt(i + ticks) === "`") ticks++;
        var fence = repeat("`", ticks);
        var close = src.indexOf(fence, i + ticks);
        if (close !== -1 && close > i + ticks) {
          var code = src.slice(i + ticks, close);
          if (code.length > 1 && code.charAt(0) === " " && code.charAt(code.length - 1) === " " && code.replace(/^ +| +$/g, "") !== "") {
            code = code.slice(1, -1);
          }
          out += '<code class="md-inline">' + escapeHtml(code) + "</code>";
          i = close + ticks;
          continue;
        }
      }

      // image ![alt](url) -> plain link with the alt text
      if (ch === "!" && src.charAt(i + 1) === "[") {
        var imgM = /^!\[([^\]]*)\]\(([^)\s]+)\)/.exec(src.slice(i));
        if (imgM) {
          var imgUrl = safeUrl(imgM[2]);
          if (imgUrl) out += '<a class="md-link" role="link" tabindex="0" data-md-href="' + escapeHtml(imgUrl) + '">' + inline(imgM[1] || imgUrl) + "</a>";
          else out += escapeHtml(imgM[0]);
          i += imgM[0].length;
          continue;
        }
      }

      // link [label](url)
      if (ch === "[") {
        var label = "";
        var j = i + 1;
        var depth = 1;
        while (j < n && depth > 0) {
          var cj = src.charAt(j);
          if (cj === "\\" && j + 1 < n) { label += cj + src.charAt(j + 1); j += 2; continue; }
          if (cj === "[") depth++;
          else if (cj === "]") { depth--; if (depth === 0) break; }
          label += cj;
          j++;
        }
        if (depth === 0 && src.charAt(j + 1) === "(") {
          var k = j + 2;
          var paren = 1;
          var url = "";
          while (k < n && paren > 0) {
            var ck = src.charAt(k);
            if (ck === "(") paren++;
            else if (ck === ")") { paren--; if (paren === 0) break; }
            url += ck;
            k++;
          }
          if (paren === 0) {
            var trimmed = url.trim();
            // drop an optional title: url "title"
            var sp = trimmed.search(/\s/);
            if (sp !== -1) trimmed = trimmed.slice(0, sp);
            var u = safeUrl(trimmed);
            if (u) {
              out += '<a class="md-link" role="link" tabindex="0" data-md-href="' + escapeHtml(u) + '">' + inline(label || u) + "</a>";
            } else {
              out += escapeHtml("[" + label + "](" + url + ")");
            }
            i = k + 1;
            continue;
          }
        }
      }

      // strong **text** / __text__
      if ((ch === "*" || ch === "_") && src.charAt(i + 1) === ch) {
        var marker = ch + ch;
        var start = i + 2;
        var end = findClosing(src, start, marker, ch === "_");
        if (end !== -1) {
          var inner = src.slice(start, end);
          if (inner.replace(/\s/g, "") !== "") {
            out += "<strong>" + inline(inner) + "</strong>";
            i = end + 2;
            continue;
          }
        }
      }

      // strikethrough ~~text~~
      if (ch === "~" && src.charAt(i + 1) === "~") {
        var endS = findClosing(src, i + 2, "~~", false);
        if (endS !== -1) {
          var innerS = src.slice(i + 2, endS);
          if (innerS.replace(/\s/g, "") !== "") {
            out += "<del>" + inline(innerS) + "</del>";
            i = endS + 2;
            continue;
          }
        }
      }

      // emphasis *text* / _text_
      if (ch === "*" || ch === "_") {
        var prev = i > 0 ? src.charAt(i - 1) : "";
        var next = i + 1 < n ? src.charAt(i + 1) : "";
        var wordChar = /[A-Za-z0-9\u4e00-\u9fff]/.test(prev);
        if (next && !/\s/.test(next) && next !== ch && !(ch === "_" && wordChar)) {
          var endE = findClosing(src, i + 1, ch, ch === "_");
          if (endE !== -1 && endE > i + 1) {
            var after = src.charAt(endE + 1);
            var okAfter = !(ch === "_" && /[A-Za-z0-9\u4e00-\u9fff]/.test(after));
            if (okAfter) {
              out += "<em>" + inline(src.slice(i + 1, endE)) + "</em>";
              i = endE + 1;
              continue;
            }
          }
        }
      }

      // bare URL
      if ((ch === "h" || ch === "H") && /^https?:\/\//i.test(src.slice(i, i + 8))) {
        var m = /^https?:\/\/[^\s<>"'`\u3000-\u303f\uff00-\uffef]+/i.exec(src.slice(i));
        if (m) {
          var raw = m[0];
          var trail = "";
          while (/[.,;:!?)\]]$/.test(raw)) { trail = raw.charAt(raw.length - 1) + trail; raw = raw.slice(0, -1); }
          // keep balanced parentheses inside the url
          var openP = (raw.match(/\(/g) || []).length;
          var closeP = (raw.match(/\)/g) || []).length;
          while (closeP > openP && /\)$/.test(raw)) { raw = raw.slice(0, -1); trail = ")" + trail; closeP--; }
          if (raw.length > 8) {
            out += '<a class="md-link" role="link" tabindex="0" data-md-href="' + escapeHtml(raw) + '">' + escapeHtml(raw) + "</a>" + escapeHtml(trail);
            i += m[0].length;
            continue;
          }
        }
      }

      // hard / soft line break
      if (ch === "\n") {
        out += "<br>";
        i++;
        // swallow the "(two spaces) + newline" hard break markup
        continue;
      }
      if ((ch === " " || ch === "\t") && src.charAt(i + 1) === "\n") {
        out += " ";
        i++;
        continue;
      }

      out += escapeHtml(ch);
      i++;
    }
    return out;
  }

  // Find the closing marker for emphasis starting at `from`.
  function findClosing(src, from, marker, wordBoundary) {
    var i = from;
    var n = src.length;
    while (i < n) {
      var ch = src.charAt(i);
      if (ch === "\\") { i += 2; continue; }
      if (ch === "`") {
        // skip code spans entirely
        var t = 0;
        while (i + t < n && src.charAt(i + t) === "`") t++;
        var close = src.indexOf(repeat("`", t), i + t);
        if (close !== -1) { i = close + t; continue; }
      }
      if (ch === marker.charAt(0)) {
        var match = true;
        for (var k = 0; k < marker.length; k++) if (src.charAt(i + k) !== marker.charAt(k)) { match = false; break; }
        if (match) {
          var prev = src.charAt(i - 1);
          if (i > from && !/\s/.test(prev)) {
            if (marker.length === 1 && src.charAt(i + 1) === marker) { i += 2; continue; }
            if (!wordBoundary || !/[A-Za-z0-9\u4e00-\u9fff]/.test(src.charAt(i + marker.length))) return i;
          }
        }
      }
      i++;
    }
    return -1;
  }

  // ---------------------------------------------------------------- blocks
  function isBlockStart(line, next) {
    if (/^\s{0,3}(```|~~~)/.test(line)) return true;
    if (/^\s{0,3}#{1,6}\s+/.test(line)) return true;
    if (/^\s{0,3}>/.test(line)) return true;
    if (/^\s{0,3}([-*_])[ \t]*(\1[ \t]*){2,}$/.test(line)) return true;
    if (listMarker(line)) return true;
    if (next !== undefined && isTableStart(line, next)) return true;
    return false;
  }

  function listMarker(line) {
    var m = /^(\s{0,3})([-*+]|\d{1,9}[.)])[ \t]+(.*)$/.exec(line);
    if (!m) return null;
    return { indent: m[1].length, ordered: /\d/.test(m[2]), text: m[3], marker: m[2] };
  }

  function splitTableRow(line) {
    var s = line.trim();
    if (s.charAt(0) === "|") s = s.slice(1);
    if (s.charAt(s.length - 1) === "|") s = s.slice(0, -1);
    var cells = [];
    var cur = "";
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (c === "\\" && s.charAt(i + 1) === "|") { cur += "|"; i++; continue; }
      if (c === "|") { cells.push(cur.trim()); cur = ""; continue; }
      cur += c;
    }
    cells.push(cur.trim());
    return cells;
  }

  function isTableStart(line, next) {
    if (line.indexOf("|") === -1 || next === undefined) return false;
    if (!/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(next)) return false;
    return splitTableRow(line).length >= 2;
  }

  function renderTable(lines, start) {
    var header = splitTableRow(lines[start]);
    var aligns = [];
    var sep = splitTableRow(lines[start + 1]);
    for (var k = 0; k < header.length; k++) {
      var cell = sep[k] || "";
      var left = cell.charAt(0) === ":";
      var right = cell.charAt(cell.length - 1) === ":";
      aligns.push(left && right ? "center" : right ? "right" : left ? "left" : "");
    }
    var cols = header.length;
    var html = '<div class="md-table-wrap"><table class="md-table"><thead><tr>';
    for (var h = 0; h < cols; h++) html += '<th' + (aligns[h] ? ' style="text-align:' + aligns[h] + '"' : "") + ">" + inline(header[h] || "") + "</th>";
    html += "</tr></thead><tbody>";
    var i = start + 2;
    while (i < lines.length && lines[i].trim() !== "" && lines[i].indexOf("|") !== -1) {
      var cells = splitTableRow(lines[i]);
      html += "<tr>";
      for (var c = 0; c < cols; c++) html += '<td' + (aligns[c] ? ' style="text-align:' + aligns[c] + '"' : "") + ">" + inline(cells[c] || "") + "</td>";
      html += "</tr>";
      i++;
    }
    html += "</tbody></table></div>";
    return { html: html, next: i };
  }

  function renderList(lines, start) {
    var first = listMarker(lines[start]);
    var ordered = first.ordered;
    var baseIndent = first.indent;
    var items = []; // each: { text: [lines] }
    var i = start;
    while (i < lines.length) {
      var line = lines[i];
      var m = listMarker(line);
      if (m && m.indent <= baseIndent + 1 && m.ordered === ordered) {
        items.push({ text: [m.text], indent: m.indent });
        i++;
        continue;
      }
      if (m && m.indent > baseIndent + 1) {
        // nested list item: attach raw lines to the current item for recursion
        if (items.length) items[items.length - 1].text.push("  " + line.replace(/^\s{0,3}/, ""));
        i++;
        continue;
      }
      // continuation line of the current item (indented or lazy paragraph)
      if (items.length && line.trim() !== "" && !isBlockStart(line) && !listMarker(line) && !/^\s{0,3}(```|~~~)/.test(line)) {
        if (/^\s{2,}\S/.test(line) || (items[items.length - 1].text.length && !/^\s*$/.test(items[items.length - 1].text[items[items.length - 1].text.length - 1]))) {
          items[items.length - 1].text.push(line.replace(/^\s{2,4}/, ""));
          i++;
          continue;
        }
      }
      break;
    }
    var tag = ordered ? "ol" : "ul";
    var cls = "md-list " + (ordered ? "md-ol" : "md-ul");
    var startNum = "";
    var numMatch = /^(\d+)/.exec(first.marker);
    if (ordered && numMatch && parseInt(numMatch[1], 10) !== 1) startNum = ' start="' + parseInt(numMatch[1], 10) + '"';
    var html = '<' + tag + ' class="' + cls + '"' + startNum + ">";
    for (var it = 0; it < items.length; it++) {
      var block = items[it].text.join("\n");
      // nested list inside the item?
      var nl = -1;
      var arr = items[it].text;
      for (var a = 1; a < arr.length; a++) {
        if (/^\s*([-*+]|\d{1,9}[.)])\s+/.test(arr[a])) { nl = a; break; }
      }
      if (nl !== -1) {
        var lead = arr.slice(0, nl).join("\n");
        var rest = arr.slice(nl);
        html += "<li>" + inline(lead) + renderBlocks(rest) + "</li>";
      } else {
        html += "<li>" + inline(block) + "</li>";
      }
    }
    html += "</" + tag + ">";
    return { html: html, next: i };
  }

  function renderBlocks(lines) {
    var out = [];
    var i = 0;
    var n = lines.length;

    while (i < n) {
      var line = lines[i];

      // blank
      if (/^\s*$/.test(line)) { i++; continue; }

      // fenced code
      var fence = /^(\s{0,3})(`{3,}|~{3,})[ \t]*([^\s`]*)[ \t]*$/.exec(line);
      if (fence) {
        var marker = fence[2];
        var fenceChar = marker.charAt(0);
        var fenceLen = marker.length;
        var lang = (fence[3] || "").replace(/[^A-Za-z0-9_+#.-]/g, "").slice(0, 24);
        var buf = [];
        i++;
        var closed = false;
        while (i < n) {
          var cm = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
          if (cm && cm[1].charAt(0) === fenceChar && cm[1].length >= fenceLen) { closed = true; i++; break; }
          buf.push(lines[i]);
          i++;
        }
        out.push(
          '<pre class="md-pre"' + (closed ? "" : ' data-open="1"') + "><code" +
          (lang ? ' class="md-code" data-lang="' + escapeHtml(lang) + '"' : ' class="md-code"') +
          ">" + escapeHtml(buf.join("\n")) + "</code></pre>"
        );
        continue;
      }

      // ATX heading
      var hd = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (hd) {
        var lvl = hd[1].length;
        out.push('<h' + lvl + ' class="md-h md-h' + lvl + '">' + inline(hd[2]) + "</h" + lvl + ">");
        i++;
        continue;
      }

      // horizontal rule
      if (/^\s{0,3}([-*_])[ \t]*(\1[ \t]*){2,}$/.test(line)) {
        out.push('<hr class="md-hr">');
        i++;
        continue;
      }

      // blockquote (recursive)
      if (/^\s{0,3}>/.test(line)) {
        var q = [];
        while (i < n && /^\s{0,3}>/.test(lines[i])) {
          q.push(lines[i].replace(/^\s{0,3}> ?/, ""));
          i++;
        }
        out.push('<blockquote class="md-quote">' + renderBlocks(q) + "</blockquote>");
        continue;
      }

      // table
      if (i + 1 < n && isTableStart(line, lines[i + 1])) {
        var tbl = renderTable(lines, i);
        out.push(tbl.html);
        i = tbl.next;
        continue;
      }

      // list
      if (listMarker(line)) {
        var list = renderList(lines, i);
        out.push(list.html);
        i = list.next;
        continue;
      }

      // paragraph: collect until blank line or another block start
      var para = [line];
      i++;
      while (i < n && !/^\s*$/.test(lines[i])) {
        // setext heading: "Title\n===" / "---"
        if (para.length === 1 && /^\s{0,3}(=+|-+)\s*$/.test(lines[i])) {
          var lv = lines[i].trim().charAt(0) === "=" ? 1 : 2;
          out.push('<h' + lv + ' class="md-h md-h' + lv + '">' + inline(para[0].trim()) + "</h" + lv + ">");
          para = null;
          i++;
          break;
        }
        if (isBlockStart(lines[i], lines[i + 1])) break;
        para.push(lines[i]);
        i++;
      }
      if (para) out.push('<p class="md-p">' + inline(para.join("\n")) + "</p>");
    }
    return out.join("");
  }

  function render(src) {
    var text = String(src === undefined || src === null ? "" : src).replace(/\r\n?/g, "\n");
    // normalize tabs to 4 spaces for indentation logic
    text = text.replace(/\t/g, "    ");
    var lines = text.split("\n");
    var html = renderBlocks(lines);
    return html;
  }

  root.InveltaMarkdown = {
    version: "1.0.0",
    render: render,
    inline: inline,
    escapeHtml: escapeHtml
  };
})(window);
