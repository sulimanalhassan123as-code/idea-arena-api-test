module.exports = (req, res) => {
  res.status(200).json({ 
    ok: true, 
    env: {
      DATABASE_URL: !!process.env.DATABASE_URL,
      GROQ_API_KEY: !!process.env.GROQ_API_KEY,
      JWT_SECRET: !!process.env.JWT_SECRET,
    }
  });
};
