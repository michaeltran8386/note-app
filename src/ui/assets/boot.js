// Bắt lỗi JS toàn cục. Tách khỏi index.html để CSP chặn được mọi script inline.
window.addEventListener("error", function(e) {
    console.error("Global JS Error:", e.error || e.message);
    var t = document.getElementById("toast");
    if (t) {
        t.textContent = "Lỗi JS: " + (e.message || e);
        t.classList.remove("hidden");
        setTimeout(function() { t.classList.add("hidden"); }, 5000);
    }
});
window.addEventListener("unhandledrejection", function(e) {
    console.error("Unhandled Promise Rejection:", e.reason);
});
