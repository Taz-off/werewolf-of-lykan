# Loup-Garou de Lykan

Cette version livre trois modes separes :

- `Local` : la base stable historique est preservee sur [`local.html`](/C:/Users/laszlo/OneDrive/Documents/jeu-loup-garou-pwa/local.html) avec la logique existante sur un seul appareil.
- `Hybride` : l'hote garde des joueurs locaux sur son appareil et connecte d'autres joueurs avec leur propre appareil.
- `Multijoueur` : un seul joueur local sur l'appareil hote, tous les autres rejoignent avec leur propre appareil.

## Architecture

- `script.js` + `style.css` : version locale stable conservee telle quelle.
- [`index.html`](/C:/Users/laszlo/OneDrive/Documents/jeu-loup-garou-pwa/index.html) + `launcher.css` : shell principal de la PWA avec le menu des trois modes.
- [`app/game-data.js`](/C:/Users/laszlo/OneDrive/Documents/jeu-loup-garou-pwa/app/game-data.js) : donnees partagees, roles, helpers de setup, modele public.
- [`app/game-flow.js`](/C:/Users/laszlo/OneDrive/Documents/jeu-loup-garou-pwa/app/game-flow.js) : moteur host-authority des modes connectes et projections privees par joueur.
- [`app/webrtc-manual.js`](/C:/Users/laszlo/OneDrive/Documents/jeu-loup-garou-pwa/app/webrtc-manual.js) : transport navigateur sans serveur, encapsule derriere des codes de partie et de confirmation.
- [`app/main.js`](/C:/Users/laszlo/OneDrive/Documents/jeu-loup-garou-pwa/app/main.js) : ecrans de creation, rejointe, salle d'attente et rendu mobile-first.

## Comment l'hote cree une partie

1. Ouvrir la PWA sur [`index.html`](/C:/Users/laszlo/OneDrive/Documents/jeu-loup-garou-pwa/index.html).
2. Choisir `Creer une partie`.
3. Ajouter les joueurs locaux si besoin.
4. Cliquer sur `Creer un code` pour chaque joueur qui rejoint avec son propre appareil.
5. Partager le `Code de la partie` au joueur.
6. Recuperer son `Code de confirmation`, le coller sur l'ecran de creation, puis valider.
7. Quand tous les joueurs sont presents, regler les roles et lancer la partie.

## Comment un joueur rejoint

1. Ouvrir la meme PWA sur son appareil.
2. Choisir `Rejoindre une partie`.
3. Entrer son pseudo.
4. Coller le `Code de la partie`.
5. Toucher `Rejoindre`.
6. Si l'app le demande, partager le `Code de confirmation` a l'organisateur.
7. Attendre l'ouverture des ecrans secrets ou publics envoyes par l'hote.

## Mode Hybride

- L'hote peut garder plusieurs joueurs locaux sur le meme appareil.
- Les joueurs distants ont des vues individuelles et ne recoivent que leurs informations autorisees.
- La logique officielle de partie reste cote hote.
- Si une connexion distante tombe en cours de partie, l'hote peut reprendre ce joueur en local pour finir la partie.

## Confidentialite des informations

- Les clients distants ne recoivent jamais l'etat complet de la partie.
- Chaque client recoit seulement :
  - son role et ses informations privees,
  - ses propres choix d'action,
  - l'etat public de la partie.
- Les fils de camp sont filtres par camp.
- Les ecrans publics n'exposent pas les roles caches avant la fin de partie.

## Limites reelles sans serveur externe

- Le transport utilise `RTCPeerConnection` avec codes opaques integres a l'interface.
- Aucun serveur de signalisation, STUN ou TURN n'est impose.
- En contrepartie, la connexion est surtout fiable sur le meme reseau local, le meme Wi-Fi ou le meme partage de connexion.
- Pour des joueurs vraiment a distance sur Internet, sans infrastructure externe, la connexion n'est pas garantie par les navigateurs.
- Chaque appareil doit deja pouvoir ouvrir la PWA par lui-meme ; le gameplay est sans serveur, mais la distribution des fichiers de l'app n'est pas faite par l'hote.
