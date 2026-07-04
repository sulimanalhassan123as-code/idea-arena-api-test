export default function handler(req, res) {
  const { url, method, body, query } = req;
  
  if (url === '/api/health' || url.endsWith('/api/health')) {
    return res.status(200).json({ status: 'ok', message: 'Native serverless works!' });
  }
  
  return res.status(200).json({ 
    url, 
    method,
    message: 'Idea Arena API',
    env: {
      db: !!process.env.DATABASE_URL,
      groq: !!process.env.GROQ_API_KEY,
    }
  });
}
