export default function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=300');
  let firebaseConfig = null;
  try {
    const source = JSON.parse(process.env.FIREBASE_CONFIG_JSON || 'null');
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      firebaseConfig = Object.fromEntries(['apiKey','authDomain','projectId','storageBucket','messagingSenderId','appId','measurementId'].filter(key => typeof source[key] === 'string').map(key => [key,source[key]]));
    }
  } catch (e) { /* no config */ }
  res.status(200).json({
    firebaseConfig,
    paypalClientId: process.env.PAYPAL_CLIENT_ID || null,
    analyticsMeasurementId: process.env.GA_MEASUREMENT_ID || null,
    authProviders: { google: process.env.AUTH_GOOGLE_ENABLED !== 'false', facebook: process.env.AUTH_FACEBOOK_ENABLED === 'true', microsoft: process.env.AUTH_MICROSOFT_ENABLED === 'true' }
  });
}
