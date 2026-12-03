import { createVideosTestModule } from '../test/create-videos-test-module';
import { VideosService } from './videos.service';

describe('VideosModule', () => {
  it('should compile and resolve VideosService', async () => {
    const module = await createVideosTestModule();

    expect(module.get(VideosService)).toBeInstanceOf(VideosService);

    await module.close();
  });
});
