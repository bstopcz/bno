// Adres wspólnej bazy wyników zawodów (Firebase Realtime Database), np.
// 'https://nazwa-projektu-default-rtdb.europe-west1.firebasedatabase.app'
// Pusty = wyniki zostają tylko w telefonie zawodnika.
// firebase: ustawienia aplikacji internetowej z konsoli Firebase (Project settings → Your apps → firebaseConfig).
// Potrzebne do logowania przez Google; puste apiKey = apka bez kont, jak dotąd. To nie są dane tajne.
window.BnoZawodyCfg = {
  baza: 'https://bno-wataha-default-rtdb.firebaseio.com',
  firebase: {
    apiKey: 'AIzaSyDrFWc7f8SZZjqcUJdqNEP2H-35fcXJucg',
    authDomain: 'bno-wataha.firebaseapp.com',
    databaseURL: 'https://bno-wataha-default-rtdb.firebaseio.com',
    projectId: 'bno-wataha',
    storageBucket: 'bno-wataha.firebasestorage.app',
    messagingSenderId: '756198879560',
    appId: '1:756198879560:web:e13fbf41b64d01e03b837d',
  },
};
