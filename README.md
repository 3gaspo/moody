# Moody

Moody consigne une humeur et une note par journée. Il propose un calendrier éditable et des statistiques de répartition des humeurs.

Le nom affiché dans l’application, les favoris et les métadonnées d’installation web est **Moody** ; le nom technique npm est `moody`. Le manifeste est dans `public/manifest.json`, l’icône de l’application dans `public/moody.svg` et le logo des paramètres dans `public/gaspo_logo.svg`.

Les icônes utilisent un canevas de 512 × 512, un fond noir opaque et des formes gris-blanc `#D9D9D9`. Les PNG `public/moody-192.png` et `moody-512.png` sont les exports standard ; `moody-maskable-512.png` (Android) et `moody-apple-touch-icon.png` (Apple, 180 × 180) appliquent la même marge de 10 % par côté, avec un symbole à 80 % de sa taille d’origine. Ils dérivent du SVG et sont référencés par le manifeste et les métadonnées Apple. Après modification du SVG, régénérer ces exports.

## Fonctionnalités

- Enregistrement de l’humeur du jour en appuyant sur sa couleur ; modification ou effacement de cette sélection.
- Palette compacte de trois colonnes sur l’accueil et bandeau indiquant l’humeur choisie.
- Note quotidienne, enregistrée à la perte du focus ou avec la commande Save lorsqu’elle est modifiée.
- Calendrier mensuel permettant de consulter, modifier ou supprimer une entrée passée.
- Humeurs majoritaires de la semaine, du mois et de l’année ; histogrammes par période avec modes Current et Average.
- Ajout, modification et suppression d’humeurs et de leurs couleurs dans les paramètres ; export CSV des journées et notes.
- Thèmes clair et sombre persistants, restauration des humeurs par défaut, effacement de l’historique ou réinitialisation complète.

## Écrans

| URL | Écran |
| --- | --- |
| `/home` | Home : humeur et note du jour |
| `/calendar` | Calendar : historique et édition des journées |
| `/statistics` | Statistics |
| `/settings` | Settings : humeurs, thème, compte, export et réinitialisations |

Dans Settings, ouvrez le volet `Moods`, fermé par défaut, pour afficher et gérer la palette d’humeurs.

La racine `/` redirige vers l’accueil. La connexion s’affiche lorsqu’aucune session n’est active. Les écrans secondaires sont chargés à la demande.

Un tutoriel présente le but de l’app, puis les fonctions principales de ses quatre onglets avec leurs icônes. Il s’ouvre à la première visite de l’accueil après connexion et sa fermeture est mémorisée pour ce compte dans le navigateur. La section Help de Settings regroupe `View tutorial` et `Detailed functionalities`, qui ouvre un guide des parcours et des calculs de l’app.

## Stack et organisation

React 19, TypeScript 5.8, Vite 6, Tailwind CSS 4, React Router, Lucide et Firebase Authentication / Firestore.

- [src/pages/](src/pages/) : écrans de l’application.
- [src/providers/Providers.tsx](src/providers/Providers.tsx) : authentification, données locales/Firebase et mutations.
- [src/lib/firebase.ts](src/lib/firebase.ts) : initialisation de Firebase.
- [src/components/AddMoodDialog.tsx](src/components/AddMoodDialog.tsx) : ajout d’une humeur.
- [src/styles/home.css](src/styles/home.css) : palette et bandeau compacts propres à Moody.
- [src/styles/](src/styles/) : imports des styles partagés et styles propres à l’application.

## Installation

Environnement de référence : Node.js 24 et npm. Exécuter les commandes depuis ce dépôt.

```bash
npm ci
npm run dev
```

Le serveur de développement écoute sur le port 3000. Ouvrir `http://localhost:3000`.

## Configuration et données

Sans configuration Firebase complète et initialisée, Moody utilise le stockage local et crée une session de développement au premier lancement. Avec Firebase, les journées et paramètres sont rattachés au compte connecté.

Le mode local conserve ses données dans le `localStorage` du navigateur, sans synchronisation entre appareils. Sa session de développement n’est pas une authentification distante. Changer de mode de stockage ne transfère pas automatiquement ces données.

Avec Firebase, `Forgot password?` envoie un lien de réinitialisation à l’adresse saisie. Le formulaire indique qu’une adresse est inconnue si Firebase le signale. Lorsque Firebase protège l’existence des comptes, l’accusé de réception reste générique.

`Continue as guest` ouvre une session de test sans compte. Les données et réglages invités restent dans le `sessionStorage` de l’onglet, sans écriture dans Firestore. Ils sont conservés au rechargement et effacés à la fermeture de l’onglet ou après confirmation avec `End guest session` dans Settings.

Pour utiliser Firebase, copier [.env.example](.env.example) vers `.env.local` et renseigner la configuration de l’application web :

```dotenv
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
```

Activer l’authentification email/mot de passe et Firestore dans le projet Firebase concerné. Ces variables sont lues par Vite au démarrage et lors du build : redémarrer le serveur ou reconstruire après une modification. Conserver les fichiers d’environnement locaux hors Git.

Dans Firebase Console → Authentication → Templates → Password reset, renseigner `Moody` dans le champ `Sender name`. [Paramètres du modèle Firebase](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config#EmailTemplate)

## Commandes et validation

| Commande | Rôle |
| --- | --- |
| `npm ci` | Installer les versions du lockfile, y compris l’archive UI locale |
| `npm run dev` | Lancer le serveur de développement sur le port 3000 |
| `npm run lint` | Vérifier les types avec `tsc --noEmit` |
| `npm run check:ui` | Vérifier l’archive UI, son empreinte, le lockfile et les réexports |
| `npm run build` | Exécuter `prebuild` puis générer le site statique dans `dist/` |
| `npm run preview` | Prévisualiser le dernier build localement |

Aucun script `npm test` n’est défini actuellement ; les contrôles disponibles sont le typage, la vérification du package UI et le build.

## Saisie quotidienne

Une date possède au plus une entrée, contenant l’humeur choisie et sa note. Effacer l’humeur depuis l’accueil conserve la note ; supprimer l’entrée dans le calendrier enlève la journée enregistrée. L’accueil n’a pas de bouton « + » : les humeurs se gèrent dans les paramètres.

Dans le calendrier, le libellé accessible d’une case donne la date complète, l’humeur si elle existe et la présence d’une note. Le dialogue d’édition affiche la date abrégée sur une ligne, par exemple `26 Nov 2026`.

Les palettes importantes et les notes restent accessibles par défilement. Les humeurs et leurs couleurs sont conservées dans les deux modes de stockage.

## Chargement et données initiales

Un échec de lecture affiche un message bref avec la commande `Reload page`, sans présenter une fausse liste vide. Le rechargement relance la lecture des données existantes. Les échecs d'enregistrement conservent leurs messages et parcours de nouvelle tentative dans le formulaire ou l'action concernés.

Les humeurs par défaut sont ajoutées à la première connexion. Les suppressions restent enregistrées en local et dans Firebase, y compris celle de la dernière humeur ; les connexions suivantes ne reconstituent pas la palette. Les notes des journées associées sont conservées et leur humeur est effacée. Les commandes explicites de restauration des humeurs et de réinitialisation restent disponibles dans Settings.


Une note en cours de saisie reste prioritaire sur le retour d’une sauvegarde plus ancienne. Les écritures de note et d’humeur sont ordonnées ; les brouillons restent associés à leur date lors du passage à minuit. Les réglages signalent les échecs de sauvegarde avec Retry, sans recharger la page.

Home et Calendar partagent les brouillons par date en mémoire dans l’onglet. Après minuit, utiliser **Resume draft** dans Calendar. Fermer le dialogue conserve la saisie. Cancel l’abandonne. Un rechargement, une déconnexion ou une réinitialisation efface les brouillons de cette session.

En local et dans les transactions Firestore, [le journal](src/lib/journal.ts) fusionne la note et l’humeur indépendamment. Deux modifications incompatibles restent visibles. **Keep my changes for review** permet de comparer et reprendre sa proposition avant un nouveau **Save**. La suppression vérifie aussi la version ouverte. Voir les [tests du journal](tests/journal.test.ts).

## Interface partagée

L’application utilise `@3gaspo/app-ui`, actuellement en version 0.1.23, pour la navigation, les titres, dialogues, formulaires, commandes, retours d’état et formats visibles. Inter et Source Sans 3 sont hébergées avec l’application. Source Sans 3 sert au titre portant le nom de l’app, et Inter au reste de l’interface. Les dates affichées utilisent `en-GB` et les heures le format 24 h ; les formats de stockage et d’export restent propres à l’application.

L’archive est incluse dans [vendor/](vendor/) et référencée par `package.json` et `package-lock.json`. Ce dépôt est installable et déployable seul : aucun accès au dépôt source voisin `app-ui` ni à un registre privé n’est nécessaire. Relancer `npm ci` après un pull qui change les dépendances. La vérification du package partagé s’exécute automatiquement avant le build.

## Déploiement

Le site statique est servi par Firebase Hosting depuis `dist/`. [firebase.json](firebase.json) redirige les routes de l’application vers `index.html` et déclare aussi les règles et index Firestore.

Après avoir authentifié la CLI Firebase et sélectionné le bon projet :

```bash
git pull
npm ci
npm run build
firebase deploy --only hosting
```

Ajouter `--project ID_DU_PROJET` si aucun projet n’est sélectionné. Un `firebase deploy` sans restriction peut aussi publier les règles et index Firestore déclarés. Un retour à une version conservée dans l’historique Firebase Hosting restaure le site, pas les données.

## Corrections du 28 novembre 2026

Le formulaire Add mood associe ses libellés au nom et au champ de couleur, avec des identifiants propres au dialogue.
