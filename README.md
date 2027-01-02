# Gestion quincaillerie

Application web : clients par ville, compte siège, cahier de jour, salariés et sous-admins.

## Lancer

```
npm install
npm start
```

Puis ouvrir http://localhost:3000. À la première ouverture, l'application demande de créer le compte du gérant.

Sur le PC de la boutique, plus simple : double-cliquer sur **Demarrer-Gestion.bat** (le serveur redémarre tout seul
s'il s'arrête). Pour que Gestion se lance à chaque ouverture de Windows, lancer une fois **Installer-demarrage-auto.bat**
(pour annuler : Win+R, `shell:startup`, supprimer le raccourci « Gestion »).

## Installer sur un autre PC

1. Copier **Installer-Nouveau-PC.bat** sur le nouveau PC (clé USB, e-mail...) et double-cliquer dessus.
2. Il installe Git et Node.js si besoin, télécharge le programme depuis GitHub dans `Bureau\Gestion-Mcn`
   (une fenêtre GitHub peut demander de se connecter), installe les composants, propose de reprendre
   une sauvegarde (`gestion-AAAA-MM-JJ.db`), crée les raccourcis **Gestion** et **Mettre à jour Gestion**
   sur le Bureau, puis lance l'application.

Les données (`data/`), les sauvegardes et `config.json` ne sont **jamais** sur GitHub : chaque PC a les siennes.

## Mettre à jour les PC après une modification

1. Sur le PC où le programme a été modifié : double-cliquer sur **Publier-modifications.bat**
   (envoie les changements sur GitHub).
2. Sur chaque autre PC : double-cliquer sur **Mettre à jour Gestion** (ou `Mettre-a-jour.bat`).
   Le serveur redémarre tout seul ; recharger la page (F5). Les données ne sont pas touchées.
   (Seul le serveur de ce dossier est redémarré, grâce à `data/server.pid`.)

## Sauvegardes

Les données sont dans `data/quincaillerie.db` (SQLite). Ne copiez pas ce fichier pendant que l'application tourne :
utilisez les sauvegardes.

- **Automatique** : chaque jour, une copie vérifiée est faite dans `sauvegardes/gestion-AAAA-MM-JJ.db`
  (30 jours gardés), avec `vapid.json`, une copie du programme (`sauvegardes/programme/`) et **RESTAURER.txt**.
- **Paramètres > Sauvegardes** (gérant) : état de la dernière sauvegarde, « Sauvegarder maintenant »,
  « Télécharger une sauvegarde » (à mettre sur une clé USB ou dans Google Drive).
- **Copie hors du PC automatique** (facultatif), dans `config.json` :
  ```json
  { "backup": { "copyTo": ["E:\\Sauvegardes Gestion", "C:\\Users\\Nom\\Google Drive\\Gestion"] } }
  ```
  `"dir"` change le dossier des sauvegardes, `"keep"` le nombre de jours gardés.
- **Disque dur externe** : toutes les 10 minutes, si les données ont changé, la sauvegarde du jour est refaite
  et recopiée sur le disque (un disque débranché est rattrapé dès qu'il revient). Avec `"appTo"`, le programme
  et l'installateur vont dans un dossier à part :
  ```json
  { "backup": { "copyTo": ["D:\\Gestion MCN\\Sauvegardes"], "appTo": "D:\\Gestion MCN\\Application" } }
  ```
  Sur un nouveau PC : brancher le disque et lancer `Application\Installer-Nouveau-PC.bat` ; il reprend tout seul
  la sauvegarde la plus récente et propose de continuer à sauvegarder sur ce disque.
- **Restaurer** (PC formaté, nouveau PC) : suivre `sauvegardes/RESTAURER.txt`.

## Mise en ligne (Fly.io)

`Dockerfile` et `fly.toml` sont prêts. Une seule machine, avec un disque permanent monté dans `/data` (base et `sauvegardes/`).
En ligne (`server/hosting.js`) : cookie réservé au HTTPS, connexion bloquée 15 minutes après 5 essais ratés, anciens mots de passe
de moins de 10 caractères à changer à la connexion, et **code d'installation** demandé pour créer le gérant ou restaurer une sauvegarde
sur un site vide (secret `CODE_INSTALLATION`, sinon un code écrit dans le journal du serveur). Sans disque permanent, le serveur refuse de démarrer.
La copie sur disque externe n'existe qu'à la boutique : en ligne, régler la boîte mail dans Paramètres > Sauvegardes.

## Envoi des mots de passe par e-mail

Copiez `config.example.json` en `config.json` et renseignez votre serveur SMTP (pour Gmail : un « mot de passe d'application »).
Sans SMTP, le mot de passe s'affiche au gérant à la création du compte et le message est gardé dans `data/outbox.log`.

**Mot de passe oublié** (page de connexion) : un code valable 15 minutes est envoyé à l'adresse du compte par cette même boîte.
Sans boîte mail réglée, l'envoi est impossible : le gérant donne un nouveau mot de passe dans Sous-admins.
**Se souvenir de moi** garde seulement l'adresse e-mail, dans ce navigateur, jamais le mot de passe.

## Annuler et rétablir

En mode écriture, les flèches du header (ou Ctrl+Z et Ctrl+Y) annulent ou rétablissent ses propres actions, 50 au plus, sur toutes les pages
sauf les comptes, mots de passe et sauvegardes. L'historique s'efface à la déconnexion ou au redémarrage du serveur.
Une action est refusée si ses données ont été modifiées entre-temps par quelqu'un d'autre (`server/undo.js`).

## Règles de calcul

- **Solde client** = factures − retours − versements + retraits espèces (± « autre »). Un solde négatif signifie que le client est en avoir.
- **Retrait espèce** : un client en avoir reprend son argent, jamais plus que son avoir. Le retrait diminue l'avoir et apparaît tout seul
  dans le cahier de jour, à sa date, dans « Retraits espèces clients ». Il se corrige dans la fiche client ou dans le cahier.
- **Compte commun** : plusieurs clients sur une seule page (bouton + d'une ville, ou menu d'un client existant), au moins 2 membres.
  Chaque opération appartient à un membre, versements impayés du compte siège compris. **Solde d'un membre** = ses opérations ;
  **solde du compte** = somme des soldes des membres. Un retrait espèce ne dépasse jamais l'avoir du membre.
  Un client qui devient un compte commun donne ses anciennes opérations au premier membre de la liste.
  Un membre retiré garde ses opérations et son solde ; ajouté de nouveau sous le même nom, il les retrouve.
- **Cacher les montants** (œil du header, ou Alt+M) : tous les montants du site deviennent des points, calendrier compris, et le restent sur ce poste.
  Un clic sur un montant le montre seul, et chaque gros total a son propre œil. Excel, PDF et impression gardent les vrais montants.
- **Versements clients du cahier** : tous les versements saisis dans les fiches clients à cette date.
- **Corriger depuis le cahier** : chaque ligne venue d'une autre page (client, tournée, salarié, compte siège) se modifie ou se supprime ici, avec la même fenêtre
  que sur sa page et les mêmes droits ; son nom ouvre cette page. Un client supprimé garde ses lignes telles quelles.
- **Compte siège** : un versement est normal, « consommation interne », « dépenses » ou « gazoil ». Les quatre se déduisent du solde,
  mais seul le versement normal a un type de paiement et sort de la caisse du cahier de jour ; la banque se choisit pour un chèque ou un virement.
  La **marge**, saisie une fois par mois, compte comme une facture : positive elle s'ajoute au solde, négative elle s'en déduit.
- **Excel, PDF et impression** : trois sorties du même document (mêmes colonnes, lignes et totaux). Une fenêtre demande quoi garder : totaux du haut,
  tableaux, colonnes, et selon la page villes ou rubriques. Une ville ou une rubrique retirée ne compte plus dans les totaux, et le document le dit (« Sans : … »).
- **Autre** (compte siège) : désignation libre, s'ajoute au solde ou s'en déduit selon le choix. Ne compte ni dans le cahier de jour ni dans le bilan.
- **Compte siège, Excel et PDF** : deux formats au choix. **Tableau complet** : les colonnes de la page, avec le calcul du solde.
  **Fin de mois** : date, désignation, facture (« Autre » y est avec son signe), versement. La marge est dans la colonne facture mais hors de son total ;
  avoirs et retours y sont en négatif, les versements impayés sont en négatif dans la colonne versement.
- **Bilan du compte siège** (sous-onglet « Bilan »), par année ou d'un inventaire au suivant : marge = somme des marges des mois, avec leur moyenne par mois ;
  chiffre d'affaires = versements (impayés retirés) + consommation interne + dépenses + gazoil − marge (une marge négative s'ajoute donc).
  Dépenses (générales + journalier + déchargement) et gazoil sont les totaux du cahier de jour ; un mois sans montant au cahier garde les lignes du compte siège.
  Un clic sur le total d'un mois l'ajoute au compte siège, daté du dernier jour du mois ; si le total change ensuite, un nouveau clic met la ligne à jour.
  Une période d'inventaire va du jour d'arrêt d'un inventaire à la veille du suivant ; une marge y compte à sa date.
  Un arrêt le 1er du mois ou le dernier jour du mois ne partage pas le mois : il est seulement marqué « inventaire » (après un arrêt
  le dernier jour, la nouvelle période commence le 1er du mois suivant).
- **Solde initial** (sous-onglet du compte siège) : solde au début du premier mois d'utilisation, repris en tête de ce mois. Aucune ligne
  ne peut être datée d'avant. On y saisit aussi la marge, la consommation interne, les dépenses, le gazoil et les versements (ou le chiffre d'affaires)
  faits depuis le dernier inventaire : ils comptent dans le bilan par inventaire, jamais dans le bilan par année ni dans le solde.
- **Salariés**, mois par mois : une **avance** se déduit du salaire du mois ; un **bon** s'ajoute au crédit du salarié, sans toucher au salaire ;
  une **retenue** se déduit du salaire du mois et du crédit. À payer = salaire − avances − retenues.
  Crédit après retenue = crédit initial + bons − retenues ; il devient le crédit initial du mois suivant.
  Une avance plus grande que le reste du salaire est partagée : le reste en avance, la différence en bon (tout en bon s'il ne reste rien).
  Une retenue ne peut dépasser ni le reste du salaire, ni le crédit. La paie de fin de mois ne va pas dans le cahier de jour. Avances et bons apparaissent tout seuls dans le
  cahier de jour (« Avance & Bon »), pas les retenues ; rien ne se saisit dans le cahier. Un salaire modifié vaut à partir du mois choisi : les mois d'avant ne changent pas.
- **Versements à la banque** : lignes « versement » du compte siège à cette date, sauf les chèques.
- **Fond de caisse du jour** = factures du jour + versements clients − dépenses − avances et bons des salariés − retraits espèces des clients − versements à la banque + fond de caisse précédent.
  Le fond précédent est le fond du dernier jour saisi (ou le fond initial défini dans Paramètres).

## Droits

Le gérant a tous les droits. Chaque sous-admin reçoit, pour Clients, Compte siège, Cahier de jour, Salariés et Calendrier : aucun accès, lecture ou écriture,
plus deux options : gérer les sous-admins et modifier les nomenclatures (FACS, FRCC, libellé des versements).
Un sous-admin ne peut jamais donner plus de droits qu'il n'en a.

**Mode lecture / écriture** : à chaque ouverture du site, tout le monde (gérant compris) est en mode lecture, où rien ne peut être modifié.
Le bouton « Lecture » du header passe en mode écriture (il devient jaune), et inversement. Sur une page que le compte n'a pas le droit de modifier, il affiche « Lecture seule ».
Le mode évite les erreurs de saisie ; les droits, eux, sont toujours vérifiés par le serveur.
