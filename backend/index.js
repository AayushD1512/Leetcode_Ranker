const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
require("dotenv").config();

const uploadRoutes = require("./routes/upload");
const leetcodeRoutes = require('./routes/leetcodeRoutes');
const authRoutes = require("./routes/auth");
const pdfRoutes = require("./routes/pdfRoutes");
const processRoutes = require("./routes/process");



const app = express();

// Middleware
app.use(cors({
  origin: "http://localhost:3000",
  credentials: true
}));
app.use(bodyParser.json());

// Routes
app.use("/api/upload", uploadRoutes);
app.use('/api/leetcode', leetcodeRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/pdf", pdfRoutes);
app.use("/api/process", processRoutes);


// Server
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
