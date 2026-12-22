// Public by design, although secret scanners flag it: it identifies the project and grants no access.
// database.rules.json decides who may do what. See https://firebase.google.com/docs/projects/api-keys
export const friendsConfig = Object.freeze({
  apiKey: 'AIzaSyBM_vowejW12yveWfhJNLMMShl01YHlOlY',
  database: 'https://deep-focus-02a77a-default-rtdb.europe-west1.firebasedatabase.app',
  googleClient: '404169295936-aijaoaka7je2rd0c0jktvs1sraearaq3.apps.googleusercontent.com',
});

// The Client ID of an app in Spotify's developer dashboard, also public by design. Empty hides everything about Spotify.
export const spotifyClient = '';
