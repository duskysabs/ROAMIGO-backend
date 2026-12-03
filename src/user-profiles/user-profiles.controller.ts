import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard.js';
import {
  SupabaseTokenGuard,
  type TokenAuthenticatedRequest,
} from '../auth/guards/supabase-token-guard.js';
import { CompleteProfileDto } from './dto/complete-profile.dto.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { UserProfilesService } from './user-profiles.service.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { UserRole } from '../generated/prisma/enums.js';

@Controller('user-profiles')
export class UserProfilesController {
  constructor(private readonly userProfilesService: UserProfilesService) {}

  // This route uses token-only authentication because users without a profile
  // cannot pass SupabaseAuthGuard, which loads the profile before continuing.
  @Post('me/complete')
  @UseGuards(SupabaseTokenGuard)
  completeMyCustomerProfile(
    @Req() request: TokenAuthenticatedRequest,
    @Body() dto: CompleteProfileDto,
  ) {
    if (!request.user) {
      throw new UnauthorizedException('Authenticated user not found');
    }

    return this.userProfilesService.completeCustomerProfile(
      request.user.id,
      dto,
    );
  }

  @Patch('me')
  @UseGuards(SupabaseAuthGuard)
  updateMyProfile(
    @Req() request: AuthenticatedRequest,
    @Body() dto: UpdateProfileDto,
  ) {
    if (!request.user) {
      throw new UnauthorizedException('Authenticated user not found');
    }

    return this.userProfilesService.updateProfile(request.user.id, dto);
  }

  @Get('me')
  @UseGuards(SupabaseAuthGuard)
  async myProfile(@Req() request: AuthenticatedRequest) {
    if (!request.user) throw new UnauthorizedException('Authenticated user not found');
    const profile = await this.userProfilesService.findByUserId(request.user.id);
    if (!profile) throw new UnauthorizedException('Profile unavailable');
    const { firstName, lastName, phoneNumber, homeAddress } = profile;
    return { firstName, lastName, phoneNumber, homeAddress };
  }

  @Get()
  @Roles(UserRole.ADMIN)
  findAll() {
    return this.userProfilesService.findAll();
  }
}
