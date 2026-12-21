import { Body, ValidationPipe, type ArgumentMetadata, type Type as NestType } from '@nestjs/common'
import { Type } from 'class-transformer'
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, Max, Min,
  ValidateIf, ValidateNested } from 'class-validator'
import { knownRoomCodeLimit, roomCodePattern } from '../../shared/rooms.js'
import type { Vote } from '../../src/results.js'
import { recentMovieLimit } from '../../src/movie-types.js'
import { RoomError } from './room-input.js'

class RoomBodyPipe extends ValidationPipe {
  override transform(value: unknown, metadata: ArgumentMetadata) {
    if (value !== undefined && (value === null || typeof value !== 'object' || Array.isArray(value))) {
      throw new RoomError('INVALID_INPUT')
    }
    return super.transform(value, metadata)
  }
}

export function RoomBody(type: NestType<object>): ParameterDecorator {
  return Body(new RoomBodyPipe({ whitelist: true, forbidNonWhitelisted: true, expectedType: type }))
}

export class EmptyRoomBody {}

export class NicknameBody {
  @IsString()
  nickname!: string
}

export class JoinByCodeBody extends NicknameBody {
  @IsString()
  joinCode!: string

  @ValidateIf((_body, value) => value !== undefined)
  @IsBoolean()
  lookupOnly?: boolean

  @ValidateIf((_body, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(knownRoomCodeLimit)
  @Matches(roomCodePattern, { each: true })
  knownRoomCodes?: string[]
}

export class StartRoomBody {
  @IsOptional()
  @IsInt()
  @Min(0)
  revision?: number

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(9)
  @IsString({ each: true })
  participantIds?: string[]
}

export class RoundActionBody {
  @IsString()
  roundId!: string
}

export class LobbyRemovalBody {
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  revision!: number
}

class RoomPreferenceBody {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @IsString({ each: true })
  genres!: string[]

  @IsIn(['known', 'hidden', 'any'])
  familiarity!: string
}

export class RoundPreferenceBody extends RoomPreferenceBody {
  @IsString()
  roundId!: string
}

export class VoteBody extends RoundActionBody {
  @IsIn(['watch', 'maybe', 'skip', 'seen'])
  vote!: Vote
}

export class SoloRoundBody {
  @IsString()
  requestId!: string

  @IsObject()
  @ValidateNested()
  @Type(() => RoomPreferenceBody)
  preference!: RoomPreferenceBody

  @ValidateIf((body: SoloRoundBody) => body.excludeMovieIds !== undefined)
  @IsArray()
  @ArrayMaxSize(recentMovieLimit)
  @IsString({ each: true })
  excludeMovieIds?: string[]
}
