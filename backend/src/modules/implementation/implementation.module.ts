import { Module } from '@nestjs/common';
import { ImplementationController } from './implementation.controller';
import { ImplementationService } from './implementation.service';
import { ProposedImageService } from './proposed-image.service';
import { SlideTextService } from './slide-text.service';

@Module({
  controllers: [ImplementationController],
  providers: [ImplementationService, ProposedImageService, SlideTextService],
})
export class ImplementationModule {}
