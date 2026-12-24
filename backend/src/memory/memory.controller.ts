import { Body, Controller, Get, Param, Post, Put, Delete, UseGuards, Req } from '@nestjs/common';
import { MemoryService } from './memory.service';
import { AuthGuard } from '../auth/auth.guard';

@Controller('memory')
@UseGuards(AuthGuard)
export class MemoryController {
  constructor(private readonly memory: MemoryService) {}

  @Post('user')
  createUser(@Req() req: any, @Body() body: any) {
    return this.memory.createUserMemory(req.user.id, body);
  }

  @Get('user')
  listUser(@Req() req: any) {
    return this.memory.listUserMemories(req.user.id);
  }

  @Get('user/:id')
  getUser(@Req() req: any, @Param('id') id: string) {
    return this.memory.getUserMemory(req.user.id, id);
  }

  @Put('user/:id')
  updateUser(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.memory.updateUserMemory(req.user.id, id, body);
  }

  @Delete('user/:id')
  deleteUser(@Req() req: any, @Param('id') id: string) {
    return this.memory.deleteUserMemory(req.user.id, id);
  }

  @Get('user/:id/versions')
  userVersions(@Req() req: any, @Param('id') id: string) {
    return this.memory.listVersions(req.user.id, id);
  }

  @Post('org/:orgId')
  createOrg(@Req() req: any, @Param('orgId') orgId: string, @Body() body: any) {
    return this.memory.createOrgMemory(req.user.id, orgId, body);
  }

  @Get('org/:orgId')
  listOrg(@Req() req: any, @Param('orgId') orgId: string) {
    return this.memory.listOrgMemories(req.user.id, orgId);
  }

  @Get('org/:orgId/:id')
  getOrg(@Req() req: any, @Param('orgId') orgId: string, @Param('id') id: string) {
    return this.memory.getOrgMemory(req.user.id, orgId, id);
  }

  @Put('org/:orgId/:id')
  updateOrg(@Req() req: any, @Param('orgId') orgId: string, @Param('id') id: string, @Body() body: any) {
    return this.memory.updateOrgMemory(req.user.id, orgId, id, body);
  }

  @Delete('org/:orgId/:id')
  deleteOrg(@Req() req: any, @Param('orgId') orgId: string, @Param('id') id: string) {
    return this.memory.deleteOrgMemory(req.user.id, orgId, id);
  }
}
