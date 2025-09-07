const express = require("express");
const router = express.Router();
const sendMail = require("../utils/sendMail");

const otpStore = {}; // Temporary in-memory store

router.post("/send-otp", async (req, res) => {
  const { email } = req.body;
  const otp = Math.floor(100000 + Math.random() * 900000).toString();

  try {
    await sendMail(email, otp);
    otpStore[email] = otp;
    setTimeout(() => delete otpStore[email], 5 * 60 * 1000); // OTP expires in 5 mins
    res.status(200).json({ message: "OTP sent!" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Failed to send OTP" });
  }
});

router.post("/verify-otp", (req, res) => {
  const { email, otp } = req.body;

  if (otpStore[email] && otpStore[email] === otp) {
    delete otpStore[email];
    res.status(200).json({ message: "OTP verified", success: true });
  } else {
    res.status(400).json({ message: "Invalid OTP", success: false });
  }
});

module.exports = router;
