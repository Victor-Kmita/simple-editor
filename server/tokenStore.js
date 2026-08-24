import { Firestore } from '@google-cloud/firestore';

const firestore = new Firestore();
const COLLECTION = 'oauth_tokens';

export async function saveTokens(userId, tokens) {
  const ref = firestore.collection(COLLECTION).doc(userId);
  await ref.set(tokens, { merge: true });
}

export async function loadTokens(userId) {
  const ref = firestore.collection(COLLECTION).doc(userId);
  const snap = await ref.get();
  return snap.exists ? snap.data() : null;
}
