import {describe} from 'vitest';
import {MemoryClusterQueue} from '../../../src/Cluster/MemoryClusterQueue.js';
import {CONTRACT_QUEUE_OPTIONS, clusterQueueContract} from '../../helpers/clusterQueueContract.js';

describe('MemoryClusterQueue', () => {
    clusterQueueContract(async() => new MemoryClusterQueue(CONTRACT_QUEUE_OPTIONS));
});