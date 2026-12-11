// Firebase project for live games (TV display + host remote + phone buzzers).
// From Firebase console → Project settings → Your apps. These values are not
// secrets: access is controlled by the database rules in
// firebase/database.rules.json. Set to null to disable live games.
export const firebaseConfig = {
  apiKey: 'AIzaSyAC8bsl4R4jFhU0S0uwCmtq-EgjCifcklM',
  authDomain: 'rbfd-training.firebaseapp.com',
  // Default (us-central1) Realtime Database URL. If the database was created
  // in another region, replace with the URL shown at the top of its Data tab.
  databaseURL: 'https://rbfd-training-default-rtdb.firebaseio.com',
  projectId: 'rbfd-training',
  storageBucket: 'rbfd-training.firebasestorage.app',
  messagingSenderId: '855559143983',
  appId: '1:855559143983:web:b405de4f0f27dde785bcda',
};
