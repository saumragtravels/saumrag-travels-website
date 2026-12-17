SAUMRAG TRAVELS - FULL STACK STARTER

Includes:
- Responsive website in public/
- Customer register/login using mobile + password (password hashes stored with bcrypt)
- Session cookie and rate limits
- Razorpay order creation and server-side signature verification
- SQLite database for customers and payment records
- WhatsApp booking/contact number configured as +91 9575810857
- Address shown as Riwa Road, Near Jio Mart, Satna, Madhya Pradesh
- Google Maps currently searches the supplied road/landmark in Satna; exact pin still needs confirmation.

RUN LOCALLY:
1. Install Node.js 20 or newer.
2. Open this folder in terminal.
3. Run: npm install
4. Copy .env.example to .env and set a long random SESSION_SECRET.
5. Add Razorpay TEST keys to .env (never add secret keys to frontend code).
6. Run: npm start
7. Open http://localhost:3000

GO LIVE:
- Create/verify a Razorpay merchant account and use TEST keys first.
- Replace with LIVE API keys only after Razorpay account activation and domain verification.
- Deploy Node server on a host supporting persistent storage (SQLite files must persist).
- Enable HTTPS; set NODE_ENV=production and a strong SESSION_SECRET.
- For production, also configure backups, privacy policy, terms, refund/cancellation policy, and monitoring.
- This starter uses password login, not OTP/SMS verification. To use OTP, connect an SMS provider.
- Payment verification is cryptographic signature verification. Add webhook verification and reconciliation before relying on it for production accounting.
- Customer login and payment endpoints require backend hosting; opening index.html directly will not enable them.


PAYTM QR PAYMENT
- Website payment section displays the supplied Paytm QR image (public/assets/paytm-qr.jpg).
- UPI ID shown: 9575810857@ptaxis.
- Customer enters the amount, scans the QR in their UPI app, then uses the WhatsApp button to send payment details and the screenshot.
- This is a static UPI QR workflow. The website cannot automatically verify the payment. Confirm the credit in your Paytm/bank account before marking a booking as paid.
- Razorpay checkout is not enabled in this version.


LIVE VEHICLE AVAILABILITY + ADMIN PANEL
- Public vehicle status appears in the Our Fleet section and refreshes from the server.
- Admin page: /admin.html.
- Set ADMIN_USERNAME and a unique ADMIN_PASSWORD (12+ characters) in .env before starting.
- Log in on /admin.html to mark each vehicle Available, Booked, In Service, or Confirm Availability and add a short note.
- Updates are stored in SQLite and appear to customers after refresh. This is a manual status board, not automatic date-wise reservation conflict detection. Confirm trip dates and final availability with the business before accepting payment.
- Use HTTPS in production. Keep .env private; never upload it to a public repository.

IMPORTANT PRODUCTION NOTES
- This is a prepared project package, not deployed/live. Hosting, domain DNS, HTTPS, persistent database storage, strong secrets, backups, and final mobile/browser testing are still required.
- Paytm QR payments are manual; check the actual Paytm/bank credit before confirming a booking.
- Customer registration and Razorpay scaffolding are separate; Razorpay keys are not needed for the Paytm QR workflow and checkout is not enabled.
