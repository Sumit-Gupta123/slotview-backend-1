require("dotenv").config();
const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const Razorpay = require("razorpay");

const app = express();
app.use(cors());
app.use(express.json());

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "SlotView Payment Backend" });
});

// 1. Create a Razorpay Order
app.post("/create-order", async (req, res) => {
  try {
    const { amountInr, slotId } = req.body;

    if (!amountInr || typeof amountInr !== "number" || amountInr <= 0) {
      return res.status(400).json({ error: "Valid amountInr is required." });
    }
    if (!slotId) {
      return res.status(400).json({ error: "slotId is required." });
    }

    const options = {
      amount: Math.round(amountInr * 100), // Convert INR to paise
      currency: "INR",
      receipt: `slot_${slotId}_${Date.now()}`.slice(0, 40),
      notes: {
        slotId: String(slotId),
      },
    };

    const order = await razorpay.orders.create(options);

    return res.json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
    });
  } catch (err) {
    console.error("Create order error:", err);
    return res.status(500).json({ error: "Failed to create Razorpay order." });
  }
});

// 2. Verify Razorpay Payment Signature
app.post("/verify-payment", (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({
        verified: false,
        error: "Missing payment verification fields.",
      });
    }

    const body = `${razorpay_order_id}|${razorpay_payment_id}`;
    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(body)
      .digest("hex");

    const isValid = expectedSignature === razorpay_signature;

    if (!isValid) {
      return res.status(400).json({
        verified: false,
        error: "Invalid payment signature.",
      });
    }

    return res.json({
      verified: true,
      paymentId: razorpay_payment_id,
    });
  } catch (err) {
    console.error("Verify payment error:", err);
    return res.status(500).json({
      verified: false,
      error: "Verification failed on server.",
    });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`SlotView backend running on port ${PORT}`);
});

const admin = require("firebase-admin");

if (!admin.apps.length) {
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });
}

// Notify Interviewer when a slot is booked
app.post("/notify-booking", async (req, res) => {
  try {
    const { interviewerId, candidateName, topic, dateTime } = req.body;
    if (!interviewerId) {
      return res.status(400).json({ error: "interviewerId is required." });
    }

    const userDoc = await admin.firestore().collection("users").doc(interviewerId).get();
    const fcmToken = userDoc.data()?.fcmToken;

    if (!fcmToken) {
      return res.json({ sent: false, reason: "Interviewer has no FCM token." });
    }

    await admin.messaging().send({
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
    return res.status(500).json({ error: "Failed to send notification." });
  }
});

// Notify Interviewer when a candidate cancels a booked slot
app.post("/notify-cancellation", async (req, res) => {
  try {
    const { interviewerId, candidateName, topic, dateTime } = req.body;
    if (!interviewerId) {
      return res.status(400).json({ error: "interviewerId is required." });
    }

    const userDoc = await admin.firestore().collection("users").doc(interviewerId).get();
    const fcmToken = userDoc.data()?.fcmToken;

    if (!fcmToken) {
      return res.json({ sent: false, reason: "Interviewer has no FCM token." });
    }

    await admin.messaging().send({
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