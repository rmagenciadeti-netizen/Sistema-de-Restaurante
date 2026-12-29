/** @type {import('next').NextConfig} */
const nextConfig = {
  // Lets the ML AI Code preview address load dev scripts (otherwise pages never become interactive).
  allowedDevOrigins: ["*.p6.mlaiworld.com", "*.vercel.run", "*.p3.mlaiworld.com", "127.0.0.1"],
};

export default nextConfig;
