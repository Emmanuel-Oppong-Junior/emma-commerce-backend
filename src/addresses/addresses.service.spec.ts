import { Test, TestingModule } from '@nestjs/testing';
import { AddressesService } from './addresses.service';
import { AddressesRepository } from './addresses.repository';
import { NotFoundException } from '@nestjs/common';
import { Address } from '../generated/prisma/client';
import { UpdateAddressInput } from './dto/update-address.input';
import { GhanaRegion } from './enums/ghana-region.enum';
import { AuditService } from '../commons/audit.service';
import { createAuditServiceMock } from '../../test/helpers/audit.helper';

const mockAddressesRepository = {
  create: jest.fn(),
  findById: jest.fn(),
  findByUser: jest.fn(),
  findAll: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  countByUser: jest.fn(),
  setDefault: jest.fn(),
};

describe('AddressesService', () => {
  let service: AddressesService;
  let addressesRepository: jest.Mocked<AddressesRepository>;

  const mockUserId = 'user1';
  const fixedDate = new Date('2025-03-18T00:00:00.000Z');
  const mockAddress: Address = {
    id: 'addr1',
    recipientName: 'Ama Mensah',
    phone: '+233244123456',
    region: GhanaRegion.GREATER_ACCRA,
    street: '123 Main St',
    city: 'Accra',
    area: 'Osu',
    landmark: null,
    ghanaPostGps: 'GA-123-4567',
    latitude: null,
    longitude: null,
    zipCode: null,
    country: 'GH',
    userId: mockUserId,
    isDefault: true,
    createdAt: fixedDate,
    updatedAt: fixedDate,
  };
  const mockAddressInput = {
    recipientName: 'Ama Mensah',
    phone: '+233244123456',
    region: GhanaRegion.GREATER_ACCRA,
    street: '123 Main St',
    city: 'Accra',
    country: 'GH',
  };

  const mockAuditService = createAuditServiceMock();

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AddressesService,
        { provide: AddressesRepository, useValue: mockAddressesRepository },
        { provide: AuditService, useValue: mockAuditService },
      ],
    }).compile();

    service = module.get<AddressesService>(AddressesService);
    addressesRepository = module.get<AddressesRepository>(AddressesRepository) as jest.Mocked<AddressesRepository>;
    jest.resetAllMocks();
  });

  describe('createAddress', () => {
    it('should create an address successfully', async () => {
      mockAddressesRepository.countByUser.mockResolvedValue(0);
      mockAddressesRepository.create.mockResolvedValue(mockAddress);

      const result = await service.createAddress(mockUserId, mockAddressInput);

      expect(addressesRepository.countByUser).toHaveBeenCalledWith(mockUserId);
      expect(addressesRepository.create).toHaveBeenCalledWith({ ...mockAddressInput, userId: mockUserId }, false);
      expect(result).toEqual(mockAddress);
    });

    it('passes isDefault to the repository instead of storing it as an address field (UAT-033)', async () => {
      mockAddressesRepository.countByUser.mockResolvedValue(1);
      mockAddressesRepository.create.mockResolvedValue(mockAddress);

      await service.createAddress(mockUserId, { ...mockAddressInput, isDefault: true });

      expect(addressesRepository.create).toHaveBeenCalledWith({ ...mockAddressInput, userId: mockUserId }, true);
    });

    it('stores country GH when the input leaves it out', async () => {
      mockAddressesRepository.countByUser.mockResolvedValue(0);
      mockAddressesRepository.create.mockResolvedValue(mockAddress);
      const withoutCountry = { ...mockAddressInput, country: undefined };

      await service.createAddress(mockUserId, withoutCountry);

      expect(addressesRepository.create).toHaveBeenCalledWith(
        { ...withoutCountry, country: 'GH', userId: mockUserId },
        false,
      );
    });

    it('should throw BadRequestException when address limit is reached', async () => {
      mockAddressesRepository.countByUser.mockResolvedValue(10);

      await expect(service.createAddress(mockUserId, mockAddressInput)).rejects.toThrow(
        'You have reached the maximum of 10 saved addresses',
      );
    });
  });

  describe('getAddress', () => {
    it("should retrieve a user's address", async () => {
      mockAddressesRepository.findById.mockResolvedValue(mockAddress);

      const result = await service.getAddress(mockUserId, 'addr1');

      expect(addressesRepository.findById).toHaveBeenCalledWith('addr1');
      expect(result).toEqual(mockAddress);
    });

    it("should throw NotFoundException if address doesn't exist", async () => {
      mockAddressesRepository.findById.mockResolvedValue(null);

      await expect(service.getAddress(mockUserId, 'addr1')).rejects.toThrow(
        new NotFoundException(`Address "addr1" not found`),
      );
    });

    it('should throw NotFoundException if address belongs to another user', async () => {
      mockAddressesRepository.findById.mockResolvedValue({ ...mockAddress, userId: 'user2' });

      await expect(service.getAddress(mockUserId, 'addr1')).rejects.toThrow(
        new NotFoundException(`Address "addr1" not found`),
      );
    });
  });

  describe('getUserAddresses', () => {
    it('should retrieve all addresses for the user', async () => {
      mockAddressesRepository.findByUser.mockResolvedValue([mockAddress]);

      const result = await service.getUserAddresses(mockUserId);

      expect(addressesRepository.findByUser).toHaveBeenCalledWith(mockUserId);
      expect(result).toEqual([mockAddress]);
    });

    it('should return an empty array if no addresses exist', async () => {
      mockAddressesRepository.findByUser.mockResolvedValue([]);

      const result = await service.getUserAddresses(mockUserId);

      expect(result).toEqual([]);
    });
  });

  describe('getAllAddresses', () => {
    it('should retrieve all addresses when no userId is provided (SUPER_ADMIN)', async () => {
      mockAddressesRepository.findAll.mockResolvedValue([mockAddress]);

      const result = await service.getAllAddresses();

      expect(addressesRepository.findAll).toHaveBeenCalled();
      expect(result).toEqual([mockAddress]);
    });

    it('should retrieve only the specified user addresses when userId is provided (ADMIN)', async () => {
      mockAddressesRepository.findByUser.mockResolvedValue([mockAddress]);

      const result = await service.getAllAddresses(mockUserId);

      expect(addressesRepository.findByUser).toHaveBeenCalledWith(mockUserId);
      expect(addressesRepository.findAll).not.toHaveBeenCalled();
      expect(result).toEqual([mockAddress]);
    });
  });

  describe('exportAllAddresses', () => {
    it('returns every address and audits the export with the actor and count, without the data', async () => {
      mockAddressesRepository.findAll.mockResolvedValue([mockAddress]);
      mockAuditService.log.mockResolvedValue(undefined);

      const result = await service.exportAllAddresses('owner1');

      expect(result).toEqual([mockAddress]);
      expect(mockAuditService.log).toHaveBeenCalledWith({
        entity: 'Address',
        entityId: '*',
        action: 'EXPORT',
        userId: 'owner1',
        details: { count: 1 },
      });
    });
  });

  describe('updateAddress', () => {
    it('should update an address successfully', async () => {
      const updatedAddress = { ...mockAddress, street: '456 Elm St' };
      mockAddressesRepository.findById.mockResolvedValue(mockAddress);
      mockAddressesRepository.update.mockResolvedValue(updatedAddress);

      const result = await service.updateAddress(mockUserId, 'addr1', {
        street: '456 Elm St',
      } as UpdateAddressInput);

      expect(addressesRepository.findById).toHaveBeenCalledWith('addr1');
      expect(addressesRepository.update).toHaveBeenCalledWith('addr1', { street: '456 Elm St' });
      expect(result).toEqual(updatedAddress);
    });

    it("should throw NotFoundException if address doesn't exist", async () => {
      mockAddressesRepository.findById.mockResolvedValue(null);

      await expect(
        service.updateAddress(mockUserId, 'addr1', { street: '456 Elm St' } as UpdateAddressInput),
      ).rejects.toThrow(new NotFoundException(`Address "addr1" not found`));
    });
  });

  describe('deleteAddress', () => {
    it('should delete an address successfully', async () => {
      mockAddressesRepository.findById.mockResolvedValue(mockAddress);
      mockAddressesRepository.delete.mockResolvedValue(mockAddress);

      const result = await service.deleteAddress(mockUserId, 'addr1');

      expect(addressesRepository.findById).toHaveBeenCalledWith('addr1');
      expect(addressesRepository.delete).toHaveBeenCalledWith(mockUserId, 'addr1');
      expect(result).toEqual(mockAddress);
    });

    it("should throw NotFoundException if address doesn't exist", async () => {
      mockAddressesRepository.findById.mockResolvedValue(null);

      await expect(service.deleteAddress(mockUserId, 'addr1')).rejects.toThrow(
        new NotFoundException(`Address "addr1" not found`),
      );
    });
  });

  describe('setDefaultAddress', () => {
    it("makes the user's own address the default", async () => {
      mockAddressesRepository.findById.mockResolvedValue(mockAddress);
      mockAddressesRepository.setDefault.mockResolvedValue(mockAddress);

      await expect(service.setDefaultAddress(mockUserId, 'addr1')).resolves.toEqual(mockAddress);
      expect(addressesRepository.setDefault).toHaveBeenCalledWith(mockUserId, 'addr1');
    });

    it("refuses another user's address as not found", async () => {
      mockAddressesRepository.findById.mockResolvedValue({ ...mockAddress, userId: 'someone-else' });

      await expect(service.setDefaultAddress(mockUserId, 'addr1')).rejects.toThrow(NotFoundException);
      expect(addressesRepository.setDefault).not.toHaveBeenCalled();
    });
  });
});
