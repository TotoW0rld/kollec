# Kollec — scanne et range tes cartes Pokémon (PWA)

Application web installable (PWA) qui fonctionne sur **iPhone et Android** : scan des cartes à la caméra,
classeurs virtuels par extension, mastersets, valeur de la collection, wishlist. Inspirée de Klasso
(application Android d'un ami, avec son accord). Gratuite, sans compte, sans publicité, non officielle.

## Fonctionnalités

| Écran | Ce qu'on peut faire |
| --- | --- |
| **Scan** | Cadre au format carte (63 × 88). Le scan automatique lit le numéro (`025/165`) et le nom, retrouve la carte et sa langue, puis propose la variante (normale, reverse, holo, 1re édition) et la quantité. Bouton de déclenchement manuel, import d'une photo, lampe (Android), choix de la langue. |
| **Séries** | Étagère de classeurs groupés par série. Barre de progression sur chaque classeur, filtre, ajout ou retrait d'extensions. |
| **Classeur** | Pages de 9 ou 12 pochettes, cartes manquantes en transparence, filtres (manquantes, possédées, doubles), **mode masterset** (pastilles N/R/H par variante), partage de la liste des manquantes. |
| **Collection** | Mur de toutes les cartes groupées par extension, valeur estimée avec évolution (▲/▼ et courbe), filtres rapides, tri, recherche. |
| **Fiche carte** | Grande image, quantités par variante, prix Cardmarket (€) ou TCGplayer ($), wishlist, lien Cardmarket. |
| **Recherche** | Recherche par nom, dans 7 langues. |
| **Réglages** | Langue des cartes, devise, export et import d'une sauvegarde JSON, aide à l'installation. |

Tout est stocké **sur le téléphone** (IndexedDB) et fonctionne **hors-ligne** pour tout ce qui a déjà été consulté.

## Comment marche la reconnaissance

L'approche reprend celle de Klasso (application Android de mon ami, avec son accord) : un catalogue local
et un score qui combine plusieurs indices. Elle est réécrite pour tourner dans un navigateur, donc sur iPhone,
sans ML Kit ni SQLite.

1. **Recadrage** : les bords réels de la carte sont détectés autour du cadre guide, même si la carte est
   un peu trop grande, trop petite ou décalée.
2. **Lecture du texte** ([Tesseract.js](https://tesseract.projectnaptha.com/)), **dans le téléphone** :
   - le numéro (`025/165`, `TG05/TG30`, `SWSH050`…), en plusieurs passes (zones agrandies pour les vieilles
     cartes, image en négatif pour les full art) ;
   - le nom (le plus gros texte du haut) et les PV ;
   - les attaques, si nécessaire.
3. **Empreinte d'image** de la photo (pHash, dHash, couleur), comparée en quelques millisecondes aux
   **20 000 empreintes précalculées** du catalogue. Même sans aucun texte lisible, les cartes les plus
   ressemblantes sont proposées.
4. **Score à indices multiples**, calculé pour chaque candidate dans le **catalogue local** (FR, EN, DE, IT, ES, PT) :
   numéro et total, code d'extension (MEW, SSP…), nom, PV, attaques, mots typiques d'une langue
   (PV/HP, Faiblesse/Weakness, Stade/Stadium…) et distance d'empreinte.
5. **Statut** : « reconnue » seulement si la meilleure carte se détache nettement, avec une vraie preuve
   (numéro, ou nom plus attaques ou image), et si sa langue est tranchée. Sinon, l'app affiche « à vérifier »
   avec les autres possibilités et le choix de la langue.

Banc d'essai (145 cartes tirées au hasard, photos simulées avec rotation, cadrage décalé, lumière, flou,
reflet et compression) : **144 sur 145 reconnues** (99 %), contre environ 65 % pour la première version,
et aucune carte marquée « reconnue » à tort.

### Mettre à jour le catalogue (nouvelle extension)

```bash
npm run catalogue   # retélécharge les fiches TCGdex et calcule les empreintes des nouvelles cartes
npm run deploy      # publie
```

Les fiches sont dans `public/catalogue/<langue>.json` (environ 300 Ko compressé par langue). Les empreintes sont
dans `public/catalogue/fp.bin` (650 Ko). L'app les télécharge à la demande, puis les garde hors-ligne.

Données des cartes, images et prix : [TCGdex](https://tcgdex.dev) (licence MIT), la même source que Klasso.

## Développement

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # version de production dans dist/
npm run preview    # teste la version de production
npm run icons      # régénère les icônes PNG (public/)
npm run catalogue  # régénère le catalogue local et les empreintes (voir plus haut)
```

## Mise en ligne (indispensable pour l'iPhone)

L'app est publiée sur GitHub Pages : **https://totow0rld.github.io/kollec/**.
Pour publier une nouvelle version : `npm run deploy` (construit l'app et pousse `dist/` sur la branche `gh-pages`).

Autres hébergements possibles :

La caméra n'est accessible qu'en **HTTPS**. Il faut donc héberger le dossier `dist/`. Toutes les options
ci-dessous sont gratuites :

- **Netlify Drop** (le plus simple) : `npm run build`, puis glisser le dossier `dist` sur
  <https://app.netlify.com/drop>.
- **GitHub Pages**, **Cloudflare Pages** ou **Vercel** : build command `npm run build`, dossier `dist`.
  Les chemins sont relatifs (`base: './'`), donc un sous-dossier comme `https://pseudo.github.io/kollec/` fonctionne.

### Installer sur iPhone

1. Ouvrir l'adresse dans **Safari**.
2. Toucher **Partager** (carré avec une flèche), puis **Sur l'écran d'accueil**, puis **Ajouter**.
3. Au premier scan, autoriser l'appareil photo.

Sur iPhone, il faut installer l'app sur l'écran d'accueil : Safari peut effacer les données d'un site
non installé après quelques semaines sans visite. Pense aussi à exporter une sauvegarde de temps en temps
(Réglages, puis Sauvegarde).

### Installer sur Android

Ouvrir l'adresse dans Chrome, puis toucher **Installer** dans Réglages, ou dans le menu ⋮ choisir
**Installer l'application**.

## Limites connues

- Les numéros minuscules en italique des très vieilles cartes (WotC, Neo) se lisent mal : le nom et la comparaison
  visuelle prennent le relais. Sinon, utilise la recherche.
- Reverse et holo ne se distinguent pas à la caméra : la variante se choisit après le scan.
- Japonais : la reconnaissance du nom marche moins bien, et certaines images manquent chez TCGdex.
- iOS : pas de contrôle de la lampe depuis le web, et l'autorisation caméra peut être redemandée à chaque ouverture.

## Structure

```
src/
  lib/tcgdex.ts     client API TCGdex + cache IndexedDB
  lib/store.ts      collection, wishlist, classeurs, réglages (IndexedDB)
  lib/ocr.ts        Tesseract.js, recadrage et prétraitement d'image
  lib/scan.ts       lecture du numéro (multi-passes), du nom, des PV et des attaques
  lib/catalogue.ts  catalogue local + empreintes (chargement, index)
  lib/recognize.ts  moteur de reconnaissance à indices multiples
  lib/fingerprint.ts empreintes d'image (commun à l'app et aux scripts)
  lib/identify.ts   analyse du numéro, similarité de noms, repli en ligne
  lib/visual.ts     repli : comparaison visuelle en ligne
  lib/price.ts      prix par variante (Cardmarket / TCGplayer)
  views/            Scan, Séries, Classeur, Collection, Recherche, Wishlist, Réglages
```

---

Kollec est une application personnelle et non officielle. Elle n'est ni produite, ni approuvée, ni affiliée à
Nintendo, Creatures, GAME FREAK ou The Pokémon Company.
