// Adres wspólnej bazy wyników zawodów (Firebase Realtime Database), np.
// 'https://nazwa-projektu-default-rtdb.europe-west1.firebasedatabase.app'
// Pusty = wyniki zostają tylko w telefonie zawodnika.
// firebase: ustawienia aplikacji internetowej z konsoli Firebase (Project settings → Your apps → firebaseConfig).
// Potrzebne do logowania przez Google; puste apiKey = apka bez kont, jak dotąd. To nie są dane tajne.
window.BnoZawodyCfg = {
  baza: 'https://bno-wataha-default-rtdb.firebaseio.com',
  firebase: { apiKey: '', authDomain: 'bno-wataha.firebaseapp.com', projectId: 'bno-wataha' },
};
