import {fail,nameKey,memberDivision} from './world.js';

// Exact club names matter: Lanesra and Lanesra Club are different clubs.
// These owner-requested migrations are limited to the specified existing world.
export const assignedClubs=[
 {world:'SNS123',club:'Lanesra Club',avatar:'thegoodShaurya'},
 {world:'SNS123',club:'Die Club',avatar:'Ships'},
 {world:'SNS123',club:'SuperNS',email:'nakulshah@gmail.com'}
];
export const folded=value=>String(value||'').normalize('NFKC').trim().toLowerCase();
const migrationKey=a=>a.world+':'+folded(a.avatar||a.email);
export function assignmentFor(user,code){return assignedClubs.find(a=>a.world===code&&((a.avatar&&folded(a.avatar)===folded(user.avatarName))||(a.email&&folded(a.email)===folded(user.email))));}
export function pendingAssignment(world,user){const a=assignmentFor(user,world.code);return a&&!world.accountAssignments?.[migrationKey(a)];}
export function reservedName(world,name){return assignedClubs.some(a=>a.world===world.code&&nameKey(a.club)===nameKey(name)&&!world.accountAssignments?.[migrationKey(a)]);}
export function clubDescriptor(world,manager){const division=memberDivision(world,manager.clubId),club=world.leagues[division].find(c=>c.id===manager.clubId);return{code:world.code,clubId:club.id,name:club.name,division};}
export function migrateAssignedClub(world,user){
 const assignment=assignmentFor(user,world?.code);if(!assignment||world.accountAssignments?.[migrationKey(assignment)])return false;
 const clubs=Object.values(world.leagues).flat().filter(c=>nameKey(c.name)===nameKey(assignment.club));
 if(!clubs.length)return false;
 if(clubs.length!==1)throw fail(409,'Your assigned club could not be uniquely identified. Contact the site owner.');
 const manager=world.managers.find(m=>m.clubId===clubs[0].id);
 if(!manager)throw fail(409,'Your assigned club has no saved manager. Contact the site owner.');
 if(manager.accountId&&manager.accountId!==user.id)throw fail(409,'Your assigned club is already linked to another account. Contact the site owner.');
 if(world.managers.some(m=>m.accountId===user.id&&m.id!==manager.id))throw fail(409,'This login already manages a different club in this world. Contact the site owner.');
 manager.accountId=user.id;delete manager.tokenHash;world.accountAssignments??={};world.accountAssignments[migrationKey(assignment)]={accountId:user.id,managerId:manager.id};return true;
}
export function isReservedClub(world,manager){return Object.values(world.leagues).flat().some(c=>c.id===manager.clubId&&reservedName(world,c.name));}
