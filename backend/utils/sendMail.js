const nodemailer = require("nodemailer");

const sendMail = async (to, otp) => {
  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
  });

  const mailOptions = {
    from: `"LeetCode Ranker" <${process.env.EMAIL_USER}>`,
    to,
    subject: "Your OTP Code",
    html: `Your OTP is: <b>${otp}</b>. It expires in 5 minutes.`,
  };

  await transporter.sendMail(mailOptions);
};

module.exports = sendMail;
