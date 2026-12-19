/** Tailwind only scans the app source, so the CSS contains exactly the classes it uses. */
module.exports = {
  content: ["./magical-athlete-tracker.jsx", "./src/app/**/*.{js,jsx}"],
  theme: { extend: {} },
  plugins: [],
};
