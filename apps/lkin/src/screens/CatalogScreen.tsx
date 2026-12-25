/** «Каталог»: обзор изделий из общей базы и базы проекта. Устройство — docs/methodology/03-programs/catalog.md. */
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import ProductCatalog from '../components/catalog/products/ProductCatalog';
import { useStore } from '../store/store';

export default function CatalogScreen() {
  const project = useStore((s) => s.activeProject);
  return <SectionErrorBoundary title="Каталог"><ProductCatalog key={project?.id || ''} projectId={project?.id || ''} projectName={project?.code || project?.name || ''} /></SectionErrorBoundary>;
}
