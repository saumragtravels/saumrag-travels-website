// IMPORTANT: Replace the demo WhatsApp number below with the business WhatsApp number.
const WHATSAPP_NUMBER = "919575810857"; // Example format: 919876543210 (country code + number, no + or spaces)

const $ = (id) => document.getElementById(id);
$("year").textContent = new Date().getFullYear();

$("menuToggle").addEventListener("click", () => $("nav").classList.toggle("open"));
document.querySelectorAll("#nav a").forEach(link => link.addEventListener("click", () => $("nav").classList.remove("open")));

function openWhatsApp(message) {
  window.open(`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`, "_blank", "noopener");
}

$("bookingForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  const message = [
    "नमस्ते Saumrag Travels, मुझे बुकिंग की जानकारी चाहिए।",
    `नाम: ${data.get("name")}`,
    `मोबाइल: ${data.get("phone")}`,
    `सेवा: ${data.get("service")}`,
    `तारीख: ${data.get("date")}`,
    `कहाँ से: ${data.get("from") || "नहीं बताया"}`,
    `कहाँ तक: ${data.get("to") || "नहीं बताया"}`,
    `अन्य जानकारी: ${data.get("message") || "नहीं"}`
  ].join("\n");
  openWhatsApp(message);
});

$("contactWhatsApp").addEventListener("click", (event) => {
  event.preventDefault();
  openWhatsApp("नमस्ते Saumrag Travels, मुझे आपकी सेवाओं की जानकारी चाहिए।");
});

$("loginOpen").addEventListener("click", () => $("loginModal").classList.add("show"));
$("loginClose").addEventListener("click", () => $("loginModal").classList.remove("show"));
$("loginModal").addEventListener("click", (event) => {
  if (event.target === $("loginModal")) $("loginModal").classList.remove("show");
});
$("demoLogin").addEventListener("click", () => {
  $("loginMessage").textContent = "यह केवल UI डेमो है। OTP login के लिए backend और SMS provider जोड़ना होगा।";
});


// Real backend account and Razorpay checkout integration.
// Configure API_BASE_URL if the backend is hosted on a different domain.
const API_BASE_URL = "";
async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}
function showAccount(message) { const el = document.getElementById("accountStatus"); if (el) el.textContent = message; }
function accountPayload() {
  return {
    name: document.getElementById("accountName").value.trim(),
    phone: document.getElementById("accountPhone").value.trim(),
    password: document.getElementById("accountPassword").value
  };
}
document.getElementById("registerBtn")?.addEventListener("click", async () => {
  try {
    const result = await apiRequest("/api/auth/register", { method: "POST", body: JSON.stringify(accountPayload()) });
    showAccount(result.message || "Registration successful.");
  } catch (e) { showAccount(e.message); }
});
document.getElementById("realLoginBtn")?.addEventListener("click", async () => {
  try {
    const p = accountPayload();
    const result = await apiRequest("/api/auth/login", { method: "POST", body: JSON.stringify({ phone: p.phone, password: p.password }) });
    showAccount(result.message || "Login successful.");
  } catch (e) { showAccount(e.message); }
});
document.getElementById("paymentWhatsAppBtn")?.addEventListener("click", () => {
  const amount = document.getElementById("paymentAmount").value.trim();
  if (!amount || Number(amount) < 1 || Number(amount) > 100000) {
    document.getElementById("paymentStatus").textContent = "कृपया ₹1 से ₹1,00,000 के बीच भुगतान राशि दर्ज करें।";
    return;
  }
  openWhatsApp(`नमस्ते Saumrag Travels, मैंने Paytm UPI QR से ₹${amount} का भुगतान किया है। मैं भुगतान का स्क्रीनशॉट भेज रहा/रही हूँ। कृपया भुगतान की पुष्टि करें।`);
});
