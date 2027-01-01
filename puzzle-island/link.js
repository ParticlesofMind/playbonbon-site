// Hands the link's own parameters on to the game. Only expected names and plain characters pass.
(function () {
  var a = document.getElementById("open"), host = a.getAttribute("data-host");
  var names = host === "join" ? ["room"] : ["f", "s", "t", "i", "q", "n", "x", "h", "m", "ms", "by"];
  var from = new URLSearchParams(location.search), to = [];
  names.forEach(function (n) {
    var v = from.get(n);
    if (v !== null && v.length <= 200) to.push(n + "=" + encodeURIComponent(v));
  });
  a.href = "bonbon-puzzleisland://" + host + (to.length ? "?" + to.join("&") : "");
})();
