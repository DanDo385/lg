// D-pad focus over rows of items. Each item: { node, data }. Rows can be
// replaced (when a shelf finishes loading); the column is kept per row so
// moving up and down returns to where you were in each row.
(function () {
  "use strict";
  var Home = window.Home;

  function Focus(options) {
    this.rows = [];
    this.row = 0;
    this.active = null; // the item that has focus right now (null before the first focus)
    this.cols = [];
    this.onChange = options.onChange || function () {};
    this.sameColumnVertically = Boolean(options.sameColumnVertically);
  }

  Focus.prototype.setRows = function (rows) {
    this.rows = rows;
    while (this.cols.length < rows.length) this.cols.push(0);
  };

  Focus.prototype.current = function () {
    var r = this.rows[this.row];
    return r && r[this.cols[this.row]];
  };

  Focus.prototype.focus = function (row, col) {
    var before = this.active;
    if (!this.rows[row] || !this.rows[row].length) return false;
    col = Math.max(0, Math.min(this.rows[row].length - 1, col));
    this.row = row;
    this.cols[row] = col;
    var now = this.current();
    this.active = now;
    if (before && before !== now) before.node.classList.remove("is-focused");
    now.node.classList.add("is-focused");
    if (before !== now) this.onChange(now, row, col);
    return true;
  };

  // Move to the next non-empty row in a direction.
  Focus.prototype.vertical = function (step) {
    for (var r = this.row + step; r >= 0 && r < this.rows.length; r += step) {
      if (this.rows[r] && this.rows[r].length) {
        var col = this.sameColumnVertically ? this.cols[this.row] : this.cols[r];
        return this.focus(r, col);
      }
    }
    return false;
  };

  Focus.prototype.horizontal = function (step) {
    var col = this.cols[this.row] + step;
    if (!this.rows[this.row] || col < 0 || col >= this.rows[this.row].length) return false;
    return this.focus(this.row, col);
  };

  // Re-apply focus after rows were rebuilt (the old nodes are gone).
  Focus.prototype.refresh = function () {
    var cur = this.current();
    if (cur) {
      this.active = cur;
      cur.node.classList.add("is-focused");
      this.onChange(cur, this.row, this.cols[this.row]);
      return;
    }
    for (var r = 0; r < this.rows.length; r++) if (this.focus(r, this.cols[r] || 0)) return;
  };

  Home.Focus = Focus;
})();
