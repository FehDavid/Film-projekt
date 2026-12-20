import type { RoomErrorCode } from '../shared/rooms'
import { RoomError } from './room-api'

export const roomErrors: Record<RoomErrorCode, string> = {
  NOT_ENOUGH_MOVIES: 'Most nincs tíz választható film teljes adatlappal. Próbáld újra később.',
  AUTH_REQUIRED: 'A szobakapcsolat lejárt. Nyisd meg újra a meghívót.',
  INVALID_INPUT: 'Adj meg egy 1–24 karakteres becenevet.',
  ROOM_NOT_FOUND: 'A szoba nem található. Ellenőrizd a meghívó linkjét.',
  ROOM_FULL: 'A szoba megtelt. Legfeljebb tízen csatlakozhatnak.',
  ROOM_STARTED: 'A kör már elindult.',
  ROOM_CHANGED: 'A szoba állapota megváltozott. Ellenőrizd a frissített adatokat.',
  HOST_ONLY: 'Ezt csak a házigazda teheti meg.',
  NOT_ENOUGH_PARTICIPANTS: 'A kör indításához legalább két résztvevőnek kell megadnia a becenevét.',
  PREFERENCES_LOCKED: 'A választásodat már rögzítettük.',
  PARTICIPANT_REMOVED: 'A házigazda kihagyott ebből a körből.',
  PARTICIPANT_NOT_REMOVABLE: 'Ez a résztvevő már nem hagyható ki a körből.',
  VOTING_NOT_OPEN: 'A szavazás még nem indult el.',
  MOVIE_NOT_IN_ROUND: 'Ez a film nem szerepel ebben a válogatásban.',
  VOTE_OUT_OF_ORDER: 'A szavazás állapota megváltozott. Frissítjük a szobát.',
  VOTE_CONFLICT: 'Erre a filmre már rögzítettünk egy szavazatot.',
  TOKEN_CONFLICT: 'A csatlakozás nem sikerült. Próbáld meg egy másik böngészőből.',
  RATE_LIMITED: 'Túl sok kérés érkezett. Várj egy kicsit, majd próbáld újra.',
  SERVICE_UNAVAILABLE: 'A szobaszolgáltatás átmenetileg nem érhető el. Próbáld újra.',
}

export function roomErrorMessage(error: unknown) {
  return error instanceof RoomError ? roomErrors[error.code] ?? roomErrors.SERVICE_UNAVAILABLE : roomErrors.SERVICE_UNAVAILABLE
}
