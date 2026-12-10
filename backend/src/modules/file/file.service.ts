import { Injectable } from '@nestjs/common';
import { CreateFileDto } from 'src/model/dtos/file/create-file.dto';
import { UpdateFileDto } from 'src/model/dtos/file/update-file.dto';

@Injectable()
export class FileService {
  create(_createFileDto: CreateFileDto) {
    return 'This action adds a new file';
  }

  findAll() {
    return `This action returns all file`;
  }

  findOne(id: number) {
    return `This action returns a #${id} file`;
  }

  update(id: number, _updateFileDto: UpdateFileDto) {
    return `This action updates a #${id} file`;
  }

  remove(id: number) {
    return `This action removes a #${id} file`;
  }
}
