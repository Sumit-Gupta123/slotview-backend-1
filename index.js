const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const Razorpay = require("razorpay");
const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

const app = express();
app.use(cors());
app.use(express.json());

// 1. Initialize Firebase Admin safely
let firebaseReady = false;
if (process.env.FIREBASE_SERVICE_ACCOUNT) {
  try {
    if (!getApps().length) {
      const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
      initializeApp({
        credential: cert(serviceAccount),
      });
    }
    firebaseReady = true;
    console.log("Firebase Admin initialized.");
  } catch (err) {
    console.error("Failed to initialize Firebase Admin:", err.message);
  }
} else {
  console.warn("FIREBASE_SERVICE_ACCOUNT is not set. Notifications disabled.");
}

// 2. Initialize Razorpay safely
let razorpay = null;
if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
  razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });
  console.log("Razorpay initialized.");
} else {
  console.warn("Razorpay keys are not set. Payment order routes disabled.");
}

// Health check
app.get("/", (req, res) => {
  res.json({
    status: "SlotView backend is running",
    firebaseReady,
    razorpayReady: Boolean(razorpay),
  });
});

// Create Razorpay order and return public keyId for Checkout
app.post("/create-order", async (req, res) => {
  try {
    if (!razorpay) {
      return res.status(503).json({ error: "Razorpay is not configured on the server." });
    }

    const { amountInr, slotId } = req.body;
    if (!amountInr || amountInr <= 0) {
      return res.status(400).json({ error: "Valid amountInr is required." });
    }

    const order = await razorpay.orders.create({
      amount: Math.round(amountInr * 100), // Amount in paise
      currency: "INR",
      receipt: `slot_${slotId || Date.now()}`,
    });

    return res.json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  } catch (err) {
    console.error("Create order error:", err);
    return res.status(500).json({ error: "Failed to create Razorpay order." });
  }
});

// Verify Razorpay payment signature
app.post("/verify-payment", (req, res) => {
  try {
    if (!process.env.RAZORPAY_KEY_SECRET) {
      return res.status(503).json({ error: "Razorpay secret is not configured." });
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: "Missing payment verification fields." });
    }

    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    const isValid = expectedSignature === razorpay_signature;
    return res.json({ verified: isValid });
  } catch (err) {
    console.error("Verify payment error:", err);
    return res.status(500).json({ error: "Payment verification failed." });
  }
});

// Notify Interviewer when a slot is booked
app.post("/notify-booking", async (req, res) => {
  try {
    if (!firebaseReady) {
      return res.status(503).json({ error: "Firebase Admin is not configured." });
    }

    const { interviewerId, candidateName, topic, dateTime } = req.body;
    if (!interviewerId) {
      return res.status(400).json({ error: "interviewerId is required." });
    }

    const userDoc = await getFirestore().collection("users").doc(interviewerId).get();
    const fcmToken = userDoc.data()?.fcmToken;

    if (!fcmToken) {
      return res.json({ sent: false, reason: "Interviewer has no FCM token." });
    }

    await getMessaging().send({
      token: fcmToken,
      notification: {
        title: "New Interview Slot Booked!",
        body: `${candidateName} booked "${topic}" for ${dateTime}.`,
      },
      data: {
        title: "New Interview Slot Booked!",
        body: `${candidateName} booked "${topic}" for ${dateTime}.`,
      },
    });

    return res.json({ sent: true });
  } catch (err) {
    console.error("Notify booking error:", err);
    return res.status(500).json({ error: "Failed to send booking notification." });
  }
});

// Notify Interviewer when a candidate cancels a booked slot
app.post("/notify-cancellation", async (req, res) => {
  try {
    if (!firebaseReady) {
      return res.status(503).json({ error: "Firebase Admin is not configured." });
    }

    const { interviewerId, candidateName, topic, dateTime } = req.body;
    if (!interviewerId) {
      return res.status(400).json({ error: "interviewerId is required." });
    }

    const userDoc = await getFirestore().collection("users").doc(interviewerId).get();
    const fcmToken = userDoc.data()?.fcmToken;

    if (!fcmToken) {
      return res.json({ sent: false, reason: "Interviewer has no FCM token." });
    }

    await getMessaging().send({
      token: fcmToken,
      notification: {
        title: "Interview Booking Cancelled",
        body: `${candidateName} cancelled "${topic}" (${dateTime}). The slot is open again.`,
      },
      data: {
        title: "Interview Booking Cancelled",
        body: `${candidateName} cancelled "${topic}" (${dateTime}). The slot is open again.`,
      },
    });

    return res.json({ sent: true });
  } catch (err) {
    console.error("Notify cancellation error:", err);
    return res.status(500).json({ error: "Failed to send cancellation notification." });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`SlotView backend running on port ${PORT}`);
});